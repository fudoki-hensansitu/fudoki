from __future__ import annotations

import json
import re
import sys
import tempfile
import traceback
from collections import Counter
from pathlib import Path

from ingestion.fiscal import manifest, refresh, run, storage
from ingestion.generic.observe import observe
from ingestion.lib import node_tables, text_checks, tree_checks

WORDS = {2023: [], 2024: [], 2025: []}


LOG = []
CHECKED = {}
CALLS = {}
real_tree, real_migrate, real_text, real_conserve = tree_checks.check_tree, node_tables.migrate_rows, run.write_text_conservation, text_checks.conserve


def logged_tree(nodes, amounts, document_kind='settlement', declared=None):
    result = real_tree(nodes, amounts, document_kind, declared)
    by_key = {n['node_key']: n for n in nodes}
    LOG.append(f"TREE {result['counts']} {result['issues'][:20]}")
    for r in result['results']:
        if r['status'] == '不一致':
            LOG.append(f"  MISMATCH {short(by_key[r['parent_node_key']])} axis={r['axis_header']} {r['header_path']} parent={r['parent_amount']} sum={r['child_sum']} diff={r['difference']} children={r['children']}")
    return result


def logged_migrate(rows, metadata):
    try:
        result = real_migrate(rows, metadata)
    except Exception as error:
        LOG.append(f'MIGRATE {error}')
        raise
    if result.issues or result.unread_amount_count or result.unresolved_parent_count:
        LOG.append(f'MIGRATE unread={result.unread_amount_count} unresolved={result.unresolved_parent_count} {result.issues[:20]}')
    return result


def logged_text(file, inputs, conversion, tables):
    CALLS[Path(file).stem] = (file, inputs, conversion)
    text_checks.conserve = lambda *a, **k: real_conserve(*a, **{**k, 'limit': 10 ** 6})
    real_text(file, inputs, conversion, tables)
    text_checks.conserve = real_conserve


tree_checks.check_tree, node_tables.migrate_rows, run.write_text_conservation = logged_tree, logged_migrate, logged_text


def before(ident, old):
    file, inputs, conversion = CALLS[ident]
    pages = sorted({r['physical_page'] for r in [*old['nodes'], *old['amounts']]} - {None})
    chars, sizes, _ = text_checks.printed_chars(inputs[0], conversion['options'], pages)
    return real_conserve(chars, old['nodes'], old['amounts'], page_sizes=sizes)['totals']


def short(n):
    return f"{n['axis_header']}/{n['code_text']}/{(n['name_text'] or '').replace(chr(10), '|')}@p{n['physical_page']} y{n['y0'] or 0:.0f}"


def view(tables):
    by_key = {n['node_key']: n for n in tables['nodes']}
    amounts = {}
    for a in tables['amounts']:
        amounts.setdefault(a['node_key'], []).append((a['header_path'], a['amount_text'], a['unit_text']))
    out = []
    for n in tables['nodes']:
        path, at = [], n
        while at:
            path.append((at['axis_header'], at['level_header'], at['code_text'], at['name_text'], at['physical_page'], at['y0'], at['department_text']))
            at = by_key.get(at['parent_node_key'])
        out.append((tuple(path), tuple(sorted(amounts.get(n['node_key'], [])))))
    return out


def main():
    folder, year = Path(sys.argv[1]), int(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    path = Path(f'ingestion/fiscal/jurisdictions/131024/{year}/settlement/expenditure.json')
    listed = storage.read_receipts() or {}
    lines, words = [], []
    document = storage.attach(manifest.read(path), listed)
    originals = run.original_files(document, remote=True)
    source = next(iter(originals.values()))
    for page in WORDS[year]:
        page_words = observe(Path(source), [page])[0].words
        words.append(f'=== p{page} ' + ' '.join(f'{w.text}@{w.x0:.1f},{w.y0:.1f}-{w.y1:.1f}' for w in sorted(page_words, key=lambda w: (w.y0, w.x0)) if w.x0 > 630 or re.match('（[款項目]', w.text)))
    if words:
        (folder / 'words.txt').write_bytes('\n'.join(words).encode()[:64000])
    try:
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            result = refresh.refresh_manifest(path, remote=True, dry_run=True, work=work)
            lines.append(f"## {year} {result['status']} {result.get('stage', '')} {result.get('reason', '')} counts={result.get('counts')}")
            lines += LOG
            for entry in result.get('tables', []):
                lines.append(f"{entry['table_id']} {entry['status']} {entry.get('reason', '')}")
            for side in sorted(work.rglob('*.coverage-uncovered.json')):
                found = json.loads(side.read_text())
                lines.append(f"UNCOVERED {side.name} {found['counts']} {len(found['uncovered'])}")
                lines += [f"  p{u['page']} {[round(v) for v in u['bbox']]} {u['text']}" for u in found['uncovered'][:150]]
            for side in []:
                found = json.loads(side.read_text())
                lines.append(f"TEXT {side.name} {found.get('totals')} {found.get('error')}")
                lines += [f"  DROP p{d['page']} y{d['y']} {d['text']}" for d in found.get('dropped_examples', ())[:60]]
            candidate = Path(result['candidate']) if 'candidate' in result else None
            if candidate and (candidate / 'manifest.json').exists():
                locate = run.candidate_locator(candidate)
                new_tables = {t['table_id']: t for t in json.loads((candidate / 'manifest.json').read_text())['tables']}
                for table in document['tables']:
                    if 'nodes' not in table or table['table_id'] not in new_tables:
                        continue
                    located = locate(new_tables[table['table_id']])
                    old = {k: node_tables.read_rows(storage.fetch(table[k]['object'], remote=True)) for k in ('nodes', 'amounts')}
                    new = {k: node_tables.read_rows(located[k]) for k in ('nodes', 'amounts')}
                    a, b = Counter(view(old)), Counter(view(new))
                    gone, came = list((a - b).elements()), list((b - a).elements())
                    keys = {n['node_key'] for n in old['nodes']} - {n['node_key'] for n in new['nodes']}
                    lines.append(f"# {table['table_id']} nodes {len(old['nodes'])}->{len(new['nodes'])} amounts {len(old['amounts'])}->{len(new['amounts'])} "
                                 f"gone={len(gone)} came={len(came)} came_axes={dict(Counter(p[0][0] for p, _ in came))} old_node_keys_gone={len(keys)}")
                    lines.append(f"TEXTBEFORE {before(table['table_id'], old)}")
                    lines.append(f"TEXTAFTER {before(table['table_id'], new)}")
                    lines += [f"KEPT setsu {sum(n['axis_header'] == '節' for n in old['nodes'])} -> {sum(n['axis_header'] == '節' for n in new['nodes'])} moku {sum(n['level_header'] == '目' for n in new['nodes'])} order {[n['node_key'] for n in new['nodes'] if n['node_key'] in {o['node_key'] for o in old['nodes']}] == [o['node_key'] for o in old['nodes']]}"]
                    lines += [f'GONE {p[0]} {v}' for p, v in gone[:40]]
                    names = Counter((p[0][2], (p[0][3] or '')) for p, _ in came if p[0][0] == '節')
                    lines += [f'NAME {c} {n!r} {k}' for (c, n), k in sorted(names.items(), key=lambda x: (int(x[0][0]), x[0][1]))]
                    twice = Counter((p[1:], p[0][2]) for p, _ in view(new) if p[0][0] == '節')
                    lines += [f'TWICE {c} under {[(x[1], x[3], x[4]) for x in p]} x{k}' for (p, c), k in twice.items() if k > 1]
                    moku = {p for p, _ in view(new) if p[0][1] == '目'}
                    have = {p[1:] for p, _ in view(new) if p[0][0] == '節'}
                    lines += [f'NOSETSU {p[0][2]} {p[0][3]!r} p{p[0][4]} / {p[1][3]}' for p in moku if p not in have]
    except Exception:
        lines.append(traceback.format_exc()[-6000:])
    (folder / 'result.txt').write_bytes('\n'.join(lines).encode()[:64000])


if __name__ == '__main__':
    main()
# 4
# 5
