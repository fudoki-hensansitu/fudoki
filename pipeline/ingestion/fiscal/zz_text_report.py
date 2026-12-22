import json
import sys
from pathlib import Path

root, target = Path(sys.argv[1]), Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)
counted, errors, read = {}, {}, 0
for path in sorted(root.glob('*.json')):
    data = json.loads(path.read_text())
    counted.update(data['counted'])
    errors.update(data['errors'])
    read += data['read']
total = {k: [sum(v[k][i] for v in counted.values()) for i in (0, 1)] for k in ('before_r5', 'after_r5', 'before', 'after')}
rows = [json.dumps({'read': read, 'changed': len(counted), 'total': total, 'errors': errors}, ensure_ascii=False)[:9000]]
rows += [f'{k} {json.dumps(v, ensure_ascii=False)}'[:1500] for k, v in sorted(counted.items(), key=lambda i: -abs(i[1]['after'][0] - i[1]['after_r5'][0]) - abs(i[1]['after'][1] - i[1]['after_r5'][1]))]
text = ''
for row in rows:
    if len((text + row).encode()) > 60000:
        break
    text += row + '\n'
(target / 'order0.txt').write_text(text)
