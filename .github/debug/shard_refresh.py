import json
import subprocess
import sys
from pathlib import Path

shard, total, output = int(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3])
paths = sorted(str(p) for p in Path('ingestion/fiscal/jurisdictions').glob('*/*/*/*.json')
               if p.name in ('expenditure.json', 'revenue.json'))
mine = [p for i, p in enumerate(paths) if i % total == shard]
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
    if item['status'] not in ('different', 'blocked', 'error'):
        continue
    lines.append(f"## {item['manifest']} {item['status']} {item.get('reason', '')[:300]}")
    for table in item.get('tables', []):
        if table.get('status') == 'same':
            continue
        for kind, part in table.get('diff', {}).get('content', {}).items():
            if part.get('same', True):
                continue
            lines.append(f"- {table['table_id']} {kind} -{part.get('removed')} +{part.get('added')} ~{part.get('changed')}")
            examples = part.get('examples', {})
            for label in ('removed', 'added'):
                for row in examples.get(label, [])[:4]:
                    lines.append(f"  {label}: p{row.get('physical_page')} {row.get('code_text') or ''} {row.get('name_text') or row.get('header_path')} {row.get('amount_text') or ''}")
            for row in examples.get('changed', [])[:3]:
                lines.append(f"  changed: {json.dumps(row['columns'], ensure_ascii=False, default=str)[:300]}")
emit(f'shard {shard} summary', json.dumps(statuses, ensure_ascii=False) + f" manifests={len(mine)}")
if lines:
    emit(f'shard {shard} diffs', '\n'.join(lines))
