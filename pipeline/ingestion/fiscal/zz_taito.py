from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import traceback
from collections import Counter
from pathlib import Path

from ingestion.fiscal import manifest, refresh, run, storage
from ingestion.lib import node_tables, text_checks

CHUNK = 60000
WORDS = {'general-initial': {2026: [163, 189, 191, 223, 237, 209, 230, 325]}}


def write(folder, name, lines):
    part, size, index = [], 0, 1
    for line in [*lines, None]:
        length = 0 if line is None else len(line.encode()) + 1
        if line is None or size + length > CHUNK:
            (folder / f'{name}-{index}.txt').write_text('\n'.join(part) or '-')
            part, size, index = [], 0, index + 1
        if line is not None:
            part.append(line)
            size += length


CALLS = {}
real_text, real_conserve = run.write_text_conservation, text_checks.conserve


def logged_text(file, inputs, conversion, tables):
    def kept(*args, **options):
        CALLS[Path(file).stem] = (args, options)
        return real_conserve(*args, **options)
    text_checks.conserve = kept
    real_text(file, inputs, conversion, tables)
    text_checks.conserve = real_conserve


run.write_text_conservation = logged_text


def view(tables):
    by_key = {n['node_key']: n for n in tables['nodes']}
    amounts = {}
    for a in tables['amounts']:
        amounts.setdefault(a['node_key'], []).append((a['header_path'], a['amount_text'], a['unit_text']))
    out = []
    for n in tables['nodes']:
        path, at = [], n
        while at:
            path.append((at['axis_header'], at['level_header'], at['code_text'], at['name_text'], at['physical_page'], at['y0'], at.get('department_text')))
            at = by_key.get(at['parent_node_key'])
        out.append((tuple(path), tuple(sorted(amounts.get(n['node_key'], [])))))
    return out


JOINS = []


def watch():
    from ingestion.generic.patterns.quirks import departments_below as below
    real = below.join

    def join(printed, priced):
        printed = [list(l) for l in printed]
        out = real(printed, priced)
        kept = {id(w) for w in out}
        texts = {w.text for w in out}
        for line in printed:
            if below.DEPARTMENT.fullmatch(below._shown(line)):
                JOINS.append(('ALONE' if all(id(w) in kept for w in line) else 'JOINED', below._shown(line), round(line[0].x0, 1), round(line[-1].x1, 1), round(line[0].y0, 1)))
        for w in out:
            if w.text.startswith('〔') and '・' in w.text and not any(w is x for l in printed for x in l):
                JOINS.append(('ROW', w.text, 0, 0, round(w.y0, 1)))
        return out
    below.join = join


def main():
    watch()
    folder, target = Path(sys.argv[1]), sys.argv[2]
    label = target if '/' in target else f'131067/{target}/initial'
    year = int(label.split('/')[1])
    folder.mkdir(parents=True, exist_ok=True)
    lines, words, offices = [], [], Counter()
    path = Path(f'ingestion/fiscal/jurisdictions/{label}/expenditure.json')
    try:
        document = storage.attach(manifest.read(path), storage.read_receipts() or {})
        originals = run.original_files(document, remote=True)
        for name, pages in WORDS.items():
            if not label.startswith('131067'):
                continue
            conversion = next(c for c in document['conversions'] if c['id'] == name)
            source = originals[conversion['inputs'][0]['sha256']]
            for page in pages.get(year, []):
                shown = subprocess.run(['pdftotext', '-f', str(page), '-l', str(page), '-layout', str(source), '-'], capture_output=True, text=True).stdout
                words.append(f'=== {name} p{page}\n{shown}')
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            result = refresh.refresh_manifest(path, remote=True, dry_run=True, work=work)
            lines.append(f"## {year} {result['status']} {result.get('stage', '')} {result.get('reason', '')} counts={result.get('counts')} units={result.get('units')}")
            for entry in result.get('tables', []):
                lines.append(f"{entry['table_id']} {entry['status']} {entry.get('reason', '')}")
            for side in sorted(work.rglob('*.text-conservation.json')):
                found = json.loads(side.read_text())
                lines.append(f"TEXT {side.name} {found.get('totals')} {found.get('error')}")
            candidate = Path(result['candidate']) if 'candidate' in result else None
            if candidate and (candidate / 'manifest.json').exists():
                locate = run.candidate_locator(candidate)
                new_tables = {t['table_id']: t for t in json.loads((candidate / 'manifest.json').read_text())['tables']}
                for table in document['tables']:
                    if table['table_id'] not in new_tables or 'nodes' not in table:
                        continue
                    located = locate(new_tables[table['table_id']])
                    old = {k: node_tables.read_rows(storage.fetch(table[k]['object'], remote=True)) for k in ('nodes', 'amounts')}
                    new = {k: node_tables.read_rows(located[k]) for k in ('nodes', 'amounts')}
                    args, options = CALLS[table['table_id']]
                    lines.append(f"DROPPED {table['table_id']} {real_conserve(args[0], old['nodes'], old['amounts'], **options)['totals']['dropped']} -> {real_conserve(*args, **options)['totals']['dropped']}")
                    price = {x['node_key']: int(x['amount_text'].replace(',', '')) for x in new['amounts'] if x['header_path'] == '説明'}
                    children = {}
                    for n in new['nodes']:
                        if n['axis_header'] == '説明' and n['code_text'] is None and n['node_key'] in price:
                            children.setdefault(n['parent_node_key'], []).append(n)
                    names = {n['node_key']: n for n in new['nodes']}
                    lines += [f"SUM {names[k]['name_text']} p{names[k]['physical_page']} {price.get(k)} = {sum(price[c['node_key']] for c in v)} ({len(v)})" for k, v in children.items()]
                    a, b = Counter(view(old)), Counter(view(new))
                    lines.append(f"# {table['table_id']} nodes {len(old['nodes'])}->{len(new['nodes'])} amounts {len(old['amounts'])}->{len(new['amounts'])} gone={sum((a - b).values())} came={sum((b - a).values())} text={real_conserve(*args, **options)['totals']['invented']} was={real_conserve(args[0], old['nodes'], old['amounts'], **options)['totals']['invented']}")
                    if label.startswith('131067'):
                        place = lambda n: (n['physical_page'], round(n['y0'], 1), n['axis_header'], n['code_text'])
                        before = {place(n): n for n in old['nodes'] if n['axis_header'] not in ('注記',)}
                        shown = Counter()
                        for n in new['nodes']:
                            if n['axis_header'] != '説明':
                                continue
                            o = before.pop(place(n), None)
                            department = n.get('department_text')
                            state = 'new' if o is None else 'same' if o['name_text'] == n['name_text'] and not department else \
                                'split' if o['name_text'] == f"{n['name_text']}〔{department}〕" else 'other'
                            shown[state] += 1
                            shown['department'] += bool(department)
                            if department:
                                offices[department] += 1
                            if state == 'other' or state != 'new' and '〔' in (n['name_text'] or '').replace('〔行政計画〕', '') or state == 'same':
                                lines.append(f"{state.upper()} p{n['physical_page']} {n['code_text']} {n['name_text']!r} [{department}] < {o['name_text']!r}")
                        lines.append(f"{table['table_id']} {dict(shown)} left={sum(k[2] == '説明' for k in before)}")
                    else:
                        lines += [f'GONE {p[:1]} {v}' for p, v in list((a - b).elements())[:20]]
                        lines += [f'CAME {p[:1]} {v}' for p, v in list((b - a).elements())[:20]]
                lines.append(f'OFFICES {dict(offices)}')
    except Exception:
        lines.append(traceback.format_exc()[-6000:])
    lines += [f'LINE {j}' for j in JOINS]
    write(folder, 'result', lines)
    write(folder, 'words', words)


if __name__ == '__main__':
    main()
