import sys, time, resource
from pathlib import Path
sys.path.insert(0, 'pipeline')
import duckdb
from serving import contract, sync_d1
snap, *files = sys.argv[1:]
INDEX = {}
import re
for f in sorted(Path('apps/api/migrations').glob('*.sql')):
    s = f.read_text()
    for n, t in re.findall(r'create (?:unique )?index if not exists "?(\w+)"? on "?(\w+)"?', s): INDEX.setdefault(t, set()).add(n)
    for n in re.findall(r'drop index if exists "?(\w+)', s): [v.discard(n) for v in INDEX.values()]
start = time.time(); tables = contract.load()
con = duckdb.connect(config={'memory_limit': '1GB', 'threads': 2, 'temp_directory': '/tmp/ddb'})
for i, f in enumerate(files): con.execute(f"attach '{f}' as w{i} (read_only)")
for name, spec in tables.items():
    cols = ', '.join(f'"{c["name"]}"' for c in spec['columns'])
    use = range(1) if name in ('jurisdiction', 'fiscal_revenue_category') else range(len(files))
    con.execute(f'create view main."{name}" as ' + ' union all '.join(f'select {cols} from w{i}.main."{name}"' for i in use))
con.execute(f"attach '{snap}' as snap (read_only)")
specs = dict(con.execute('select table_name, spec from snap.main._snapshot').fetchall())
total = rows = 0
for name in sync_d1.ordered(tables):
    if specs.get(name) != sync_d1.spec_json(tables[name]):
        print('DIFF', name, 'skip: 写しの列が今の定義と違う（D1 を読んで比べる表）'); continue
    d = sync_d1.snapshot_diff(con, name, tables[name]); n = len(INDEX.get(name, ()))
    cost = sync_d1.rows_written(len(d.deletes), n) + 2 * sync_d1.rows_written(len(d.writes), n)
    dup = con.execute(f'select count(*) - count(distinct "{tables[name]["primary_key"]}") from main."{name}"').fetchone()[0]
    print('DIFF', name, 'delete', len(d.deletes), 'write', len(d.writes), 'cost', cost, 'index', n, 'duplicate_pk', dup)
    total += cost; rows += len(d.deletes) + len(d.writes)
print('DIFF_TOTAL rows', rows, 'cost', total, 'seconds', round(time.time() - start), 'peak_gb', round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2**20, 2))
