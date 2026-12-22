from __future__ import annotations

import functools
import json
import sys
import tempfile
import traceback
from pathlib import Path

from ingestion.fiscal import manifest, refresh, run, storage
from ingestion.lib import node_tables, text_checks

text_checks.conserve = functools.partial(text_checks.conserve, limit=10 ** 6)


LOG = []
from ingestion.generic import tree
_items, _apply = tree.items, tree.apply_layout


def show(it):
    return f"{it.role}/{it.code}/{it.name}/lv{it.level}/am{len(it.amounts)}/" + ' '.join(f'{g.text}@{g.x0:.1f},{g.y0:.1f},{g.x1:.1f}' for l in it.lines for g in l)


def spy(kind, original):
    def wrapped(*args, **kwargs):
        result = original(*args, **kwargs)
        for i, it in enumerate(result):
            if '通信運搬' in it.name and it.page in (146, 162):
                LOG.append(f'SPY {kind} ' + ' || '.join(show(x) for x in result[max(0, i - 1):i + 3]))
                if kind == 'items':
                    group = args[0]
                    LOG.append('SPYBANDS ' + ' || '.join(f'{b.header} {b.x0:.1f}-{b.x1:.1f} rows{[round(r, 1) for r in b.rows if it.y0 - 30 < r < it.y1 + 40]} ' + ' '.join(f'{w.text}@{w.x0:.1f},{w.y0:.1f}' for w in b.words if it.y0 - 5 < w.y0 < it.y1 + 25) for b in group.bands) + f" settings {kwargs.get('settings')} limit {kwargs.get('limit')}")
        return result
    return wrapped


tree.items, tree.apply_layout = spy('items', _items), spy('layout', _apply)


def short(n):
    return f"{n.get('axis_header')}/{n.get('code_text')}/{n.get('name_text')}@p{n.get('physical_page')} y{n.get('y0') or 0:.0f}-{n.get('y1') or 0:.0f}"


def compare(name, work, listed):
    path = Path('ingestion/fiscal/jurisdictions') / name.split(':')[0] / f"{(name.split(':') + ['expenditure'])[1]}.json"
    lines = []
    result = refresh.refresh_manifest(path, remote=True, dry_run=True, work=work)
    lines.append(f"## {name} {result['status']} {result.get('stage', '')} {result.get('reason', '')} {result.get('elapsed_seconds')}s counts={result.get('counts')}")
    for entry in result.get('tables', []):
        if entry['status'] == refresh.BLOCKED:
            lines.append(f"BLOCKED {entry['table_id']} {entry.get('reason')}")
    if 'candidate' not in result or not (Path(result['candidate']) / 'manifest.json').exists():
        return lines
    document = storage.attach(manifest.read(path), listed)
    folder = Path(result['candidate'])
    for want, ident, pages in (('132136/2024/settlement', 'general-settlement', (146, 160, 161, 162)),):
        if name == want:
            from ingestion.generic.observe import observe
            conversion = next(c for c in document['conversions'] if c['id'] == ident)
            source = manifest.resolved_inputs(document, conversion, manifest.selection_for(document))[0]
            originals = run.original_files(document, remote=True, conversion_ids={ident})
            for page in observe(Path(originals[source['sha256']]), list(pages)):
                lines += [f"WORDS p{page.number} " + ' '.join(f"{w.text}@{w.x0:.0f},{w.y0:.0f}" for w in sorted(page.words, key=lambda w: (w.y0, w.x0)) if w.y0 < 200 or w.y0 > 600)]
    if name == '132144/2025/initial':
        for side in folder.rglob('*.text-conservation.json'):
            found = json.loads(side.read_text())
            lines += [f"DROP {side.name} p{d['page']} y{d['y']} {d['text']}" for d in found.get('dropped_examples', ()) if 60 <= d['page'] <= 66]
        for t in document['tables']:
            lines += [f"NODE {t['table_id']} {short(n)} x{n['x0']}" for n in node_tables.read_rows(storage.fetch(t['nodes']['object'], remote=True))
                      if 62 <= n['physical_page'] <= 64 and n['axis_header'] == '節' and t['conversion_id'].startswith('general')]
    locate = run.candidate_locator(folder)
    new_tables = {t['table_id']: t for t in json.loads((folder / 'manifest.json').read_text())['tables']}
    lines += LOG
    for table in document['tables']:
        if table['conversion_id'] not in result['stale_conversions'] or 'nodes' not in table:
            continue
        ident = table['table_id']
        located = locate(new_tables[ident])
        old = {k: node_tables.read_rows(storage.fetch(table[k]['object'], remote=True)) for k in ('nodes', 'amounts')}
        new = {k: node_tables.read_rows(located[k]) for k in ('nodes', 'amounts')}
        lines.append(f"# {table['conversion_id']} {ident} nodes {len(old['nodes'])}->{len(new['nodes'])} amounts {len(old['amounts'])}->{len(new['amounts'])}")
        if len(old['nodes']) == len(new['nodes']):
            columns = {}
            for a, b in zip(old['nodes'], new['nodes']):
                for key in a:
                    if a[key] != b.get(key):
                        columns[key] = columns.get(key, 0) + 1
                if any(a[k] != b.get(k) for k in ('node_key', 'y0', 'x1')) and a['name_text'] == b['name_text']:
                    lines.append(f"MOVED {short(a)} {a['node_key']} => {short(b)} {b['node_key']}")
                if a['name_text'] != b['name_text'] or a.get('department_text') != b.get('department_text'):
                    lines.append(f"NAME {short(a)} => {b['name_text']} [{b.get('y1') or 0:.0f}]")
            lines.append(f'columns {columns}')
        else:
            keys = {(n['axis_header'], n['code_text'], n['name_text'], n['physical_page'], n['y0']) for n in new['nodes']}
            olds = {(n['axis_header'], n['code_text'], n['name_text'], n['physical_page'], n['y0']) for n in old['nodes']}
            lines += ['GONE ' + short(n) for n in old['nodes'] if (n['axis_header'], n['code_text'], n['name_text'], n['physical_page'], n['y0']) not in keys]
            lines += ['CAME ' + short(n) for n in new['nodes'] if (n['axis_header'], n['code_text'], n['name_text'], n['physical_page'], n['y0']) not in olds]
        columns = {}
        for a, b in zip(old['amounts'], new['amounts']):
            for key in a:
                if a[key] != b.get(key):
                    columns[key] = columns.get(key, 0) + 1
        lines.append(f'amount columns {columns}')
        changed = [a['physical_page'] for a, b in zip(old['nodes'], new['nodes']) if a['name_text'] != b['name_text']]
        if changed:
            conversion = next(c for c in document['conversions'] if c['id'] == table['conversion_id'])
            source = manifest.resolved_inputs(document, conversion, manifest.selection_for(document))[0]
            if source.get('pdf_type') == 'text' and conversion['converter'].endswith('generic_text/convert.py'):
                originals = run.original_files(document, remote=True, conversion_ids={conversion['id']})
                source.update(path=Path(originals[source['sha256']]), target=document['target'], direction=document['direction'], ocr=[])
                pages = sorted({r['physical_page'] for r in [*new['nodes'], *new['amounts']] if r.get('physical_page')})
                chars, sizes, _ = text_checks.printed_chars(source, conversion['options'], pages)
                for label, rows in (('before', old), ('after', new)):
                    r = text_checks.conserve(chars, rows['nodes'], rows['amounts'], page_sizes=sizes, limit=10 ** 6)
                    lines.append(f"CHECK {label} {r['totals']}")
                    lines.append(f'CHECKPAGES {label} ' + ' '.join(f"p{p}:{r['pages'].get(p, {}).get('dropped')}/{r['pages'].get(p, {}).get('invented')}"
                                                             for q in changed for p in (q, q + 1, q + 2)))
    return lines


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    listed = storage.read_receipts() or {}
    text = []
    with tempfile.TemporaryDirectory() as work:
        for name in sys.argv[2].split():
            try:
                text += compare(name, Path(work), listed)
            except Exception:
                text.append(f'## {name}\n{traceback.format_exc()[-1500:]}')
            joined = '\n'.join(text)
            (folder / 'out.txt').write_text(joined.encode()[:64000].decode(errors='ignore'))


if __name__ == '__main__':
    main()
