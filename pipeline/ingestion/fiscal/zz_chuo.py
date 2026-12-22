from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import traceback
from collections import Counter
from pathlib import Path

from ingestion.fiscal import manifest, refresh, run, storage
from ingestion.lib import node_tables

WORDS = {2023: [96, 97, 98, 126, 177, 204, 226], 2024: [], 2025: []}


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
        text = subprocess.run(['pdftotext', '-f', str(page), '-l', str(page), '-layout', str(source), '-'], capture_output=True, text=True).stdout
        words.append(f'=== p{page}\n{text}')
    if words:
        (folder / 'words.txt').write_bytes('\n'.join(words).encode()[:64000])
    try:
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            result = refresh.refresh_manifest(path, remote=True, dry_run=True, work=work)
            lines.append(f"## {year} {result['status']} {result.get('stage', '')} {result.get('reason', '')} counts={result.get('counts')}")
            for entry in result.get('tables', []):
                lines.append(f"{entry['table_id']} {entry['status']} {entry.get('reason', '')}")
            for side in sorted(work.rglob('*.coverage-uncovered.json')):
                found = json.loads(side.read_text())
                lines.append(f"UNCOVERED {side.name} {found['counts']} {len(found['uncovered'])}")
                lines += [f"  p{u['page']} {[round(v) for v in u['bbox']]} {u['text']}" for u in found['uncovered'][:150]]
            for side in sorted(work.rglob('*.text-conservation.json')):
                found = json.loads(side.read_text())
                lines.append(f"TEXT {side.name} {found['totals']}")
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
