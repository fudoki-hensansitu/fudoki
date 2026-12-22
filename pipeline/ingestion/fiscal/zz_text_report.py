import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

root, target = Path(sys.argv[1]), Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)
counted, errors = {}, {}
for path in sorted(root.glob('*.json')):
    data = json.loads(path.read_text())
    counted.update(data['counted'])
    errors.update(data['errors'])


def write(name: str, rows: list[str]) -> None:
    chunk, number = '', 0
    for row in rows:
        row = row[:3000] + '\n'
        if chunk and len((chunk + row).encode()) > 60000:
            (target / f'{name}{number}.txt').write_text(chunk)
            chunk, number = '', number + 1
        chunk += row
    (target / f'{name}{number}.txt').write_text(chunk or '-')


groups = defaultdict(lambda: Counter())
lines = {kind: defaultdict(Counter) for kind in ('lines', 'gone', 'fresh')}
for ident, v in counted.items():
    code, year, slot, _, table = ident.split('/', 4)
    key = f'{code} {slot}' + (' scan' if v['scan'] else '')
    groups[key].update({'old': v['old_text'], 'new': v['text'], 'old_inv': v['old_invented'], 'inv': v['invented'],
                        'chars': v['chars'], 'tables': 1, 'funding': v['by_kind'].get('財源内訳', 0)})
    for kind in lines:
        for line, count in v[kind]:
            lines[kind][key][line[:40]] += count
total = sum(groups.values(), Counter())
scans = sum((g for k, g in groups.items() if k.endswith('scan')), Counter())
rows = [json.dumps({**total, 'errors': len(errors), 'scan': dict(scans)}, ensure_ascii=False)]
for key, g in sorted(groups.items(), key=lambda item: -item[1]['new']):
    top = {kind: ' / '.join(f'{l}×{c}' for l, c in sorted(lines[kind][key].items(), key=lambda x: -len(x[0]) * x[1])[:n])
           for kind, n in (('lines', 7), ('gone', 7), ('fresh', 3))}
    rows.append(f"{key}\told {g['old']}\tnew {g['new']}\tinv {g['old_inv']}→{g['inv']}\tfunding {g['funding']}\tchars {g['chars']}\tNOW {top['lines']}\tGONE {top['gone']}\tFRESH {top['fresh']}")
write('groups', rows)
write('tables', ['\t'.join(map(str, (ident, v['old_text'], v['text'], v['old_invented'], v['invented'], v['chars'],
                                    ' / '.join(f'{l[:30]}×{c}' for l, c in v['lines'][:3])))) for ident, v in sorted(counted.items(), key=lambda i: -i[1]['text'])
                 if v['text'] or v['old_text'] or v['invented']])
write('invented', [f"{ident}\t{v['invented']}\t" + ' | '.join(f"{e['output']}<-{e['printed']}" for e in v['invented_examples'])[:500]
                   for ident, v in sorted(counted.items(), key=lambda i: -i[1]['invented']) if v['invented']][:90])
write('errors', [f'{k}\t{v[:300]}' for k, v in sorted(errors.items())])

for rule in ('_funding_columns',):
    hidden = defaultdict(Counter)
    for ident, v in counted.items():
        code, _, slot, _, _ = ident.split('/', 4)
        for line, count in v['audit'][rule]:
            hidden[f'{code} {slot}'][line[:45]] += count
    write('audit' + rule, [f"{key}\t" + ' / '.join(f'{l}×{c}' for l, c in sorted(found.items(), key=lambda x: -len(x[0]) * x[1])[:28])
                           for key, found in sorted(hidden.items(), key=lambda i: -sum(len(l) * c for l, c in i[1].items()))])
