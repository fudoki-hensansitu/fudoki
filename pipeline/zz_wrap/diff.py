from __future__ import annotations
import json, os, sys, time
from collections import Counter
from pathlib import Path
from ingestion.fiscal import tables
from ingestion.generic.layout import normalize
from ingestion.lib.node_tables import read_rows
from ingestion.paths import PIPELINE


def read(name):
    d = tables.SETS / name
    out = {}
    for table in json.loads((d / tables.INDEX).read_text()):
        if 'nodes' in table:
            nodes = read_rows(d / table['nodes']['object']['file'])
            amounts = read_rows(d / table['amounts']['object']['file'])
            money = {}
            for a in amounts:
                money.setdefault(a['node_key'], []).append((a['header_path'], a['amount_text']))
            out[table['table_id']] = (nodes, money, amounts)
    return out


def compare(path, old, new):
    lines, counts = [], Counter()
    a, b = read(old), read(new)
    for t in sorted(set(a) | set(b)):
        if t not in a or t not in b:
            counts['table'] += 1
            continue
        (na, ma, aa), (nb, mb, ab) = a[t], b[t]
        total = lambda rows: Counter((r['header_path'], r['amount_text']) for r in rows)
        if total(aa) != total(ab):
            counts['money'] += 1
            lines.append(f'  !! {t} 金額 -{list((total(aa) - total(ab)).items())[:4]} +{list((total(ab) - total(aa)).items())[:4]}')
        key = lambda n: (n['physical_page'], n['axis_header'], n['node_key'])
        ka, kb = {key(n): n for n in na}, {key(n): n for n in nb}
        show = lambda n, m: normalize(n.get('code_text') or '') + ' ' + normalize(n.get('name_text') or '') + ('*' if n['node_key'] in m else '')
        for k in sorted(set(ka) | set(kb), key=str):
            x, y = ka.get(k), kb.get(k)
            if x is not None and y is not None:
                if show(x, ma) != show(y, mb):
                    counts['name'] += 1
                    lines.append(f'  {t[:22]} p{k[0]} [{x["level_header"] or k[1]}] {show(x, ma)} → {show(y, mb)}')
            elif k[1] != '注記':
                n, m = (x, ma) if y is None else (y, mb)
                counts['gone' if y is None else 'born'] += 1
                lines.append(f'  {t[:22]} p{k[0]} [{n["level_header"] or k[1]}] {"消" if y is None else "増"} {show(n, m)}')
    return counts, lines


def main():
    index, count, cap = int(os.environ['INDEX']), int(os.environ['COUNT']), int(os.environ.get('CAP', '400'))
    old = json.loads(Path(os.environ['KEYS']).read_text())
    new = {p: n for p, n in tables.names([PIPELINE / p for p in old if (PIPELINE / p).exists()]).items() if n}
    only = Path('zz_wrap/only').read_text().split() if Path('zz_wrap/only').exists() else None
    chosen = [p for p in new if only is None or any(o in p for o in only)]
    groups = sorted(tables.groups([PIPELINE / p for p in chosen]), key=lambda g: -sum(p.stat().st_size for p in g))
    mine = [p for i, g in enumerate(groups) if i % count == index for p in g]
    started = time.time()
    names = {tables.relative(p): old[tables.relative(p)] for p in mine}
    have = tables.restore_all(names, remote=True)
    result = tables.convert_all(mine, upload=False)
    total = Counter()
    print('=== RESULT')
    for path in sorted(names):
        if path in result['failed']:
            print(f'FAILED {path}: {result["failed"][path][:1500]}')
            continue
        if names[path] not in have:
            print('NOOLD', path)
            continue
        counts, lines = compare(path, names[path], new[path])
        total.update(counts)
        if counts:
            print(f'## {path.split("jurisdictions/")[1]} {dict(counts)}')
            print('\n'.join(line[:160] for line in lines[:cap]))
    print(f'=== TOTAL {dict(total)} converted {result["converted"]} failed {len(result["failed"])} {time.time() - started:.0f}s')


if __name__ == '__main__':
    main()
