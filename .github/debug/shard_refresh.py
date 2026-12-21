import json
import subprocess
import sys
from pathlib import Path

shard, total, output = int(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3])
paths = sorted(str(p) for p in Path('ingestion/fiscal/jurisdictions').glob('*/*/*/*.json')
               if p.name in ('expenditure.json', 'revenue.json') and p.parts[-3] != 'layouts')
mine = [p for i, p in enumerate(paths) if i % total == shard]
import os
if os.environ.get('ONLY'):
    mine = [p for p in paths if os.environ['ONLY'] in p]
command = ['uv', 'run', 'python', '-m', 'ingestion.fiscal.run', 'refresh', '--remote', '--dry-run',
           '--output', str(output)]
for p in mine:
    command += ['--manifest', p]
subprocess.run(command, check=False)


def emit(title: str, body: str) -> None:
    for start in range(0, max(len(body), 1), 1200):
        part = body[start:start + 1200].replace('%', '%25').replace('\r', '').replace('\n', '%0A')
        print(f'::notice title={title}::{part}', flush=True)


if not output.exists():
    emit(f'shard {shard} no report', 'report missing')
    sys.exit(0)
report = json.loads(output.read_text())
statuses = {}
lines = []
for item in report['manifests']:
    statuses[item['status']] = statuses.get(item['status'], 0) + 1
    if item['status'] not in ('different', 'blocked', 'error') and not os.environ.get('ONLY'):
        continue
    parts = []
    for table in item.get('tables', []):
        if table.get('status') == 'same':
            continue
        nodes = table.get('diff', {}).get('content', {}).get('nodes', {})
        added = [str(r.get('name_text'))[:40] for r in nodes.get('examples', {}).get('added', [])[:2]]
        parts.append(f"{table['table_id']}:-{nodes.get('removed')}+{nodes.get('added')}~{nodes.get('changed')} {added}")
    name = item['manifest'].replace('ingestion/fiscal/jurisdictions/', '').replace('/expenditure.json', '')
    lines.append(f"{name} {item['status']} {item.get('reason', '')[:120]} {' | '.join(parts)[:700]}")
emit(f'shard {shard} {sys.argv[4]}', json.dumps(statuses) + '\n' + '\n'.join(lines))
