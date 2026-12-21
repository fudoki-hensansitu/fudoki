import sys, json, os
from pathlib import Path
sys.path.insert(0, 'pipeline')
import duckdb
from serving import contract
names = list(contract.load())
queria = ['queria_expenditure__detail', 'queria_expenditure__expenditure', 'queria_expenditure__origin', 'queria_expenditure__origin_link', 'queria_expenditure__subject']
total, shared = {}, {}
for path in sys.argv[1:]:
    con = duckdb.connect(path, read_only=True)
    print('FILE', path, round(os.path.getsize(path) / 2**30, 2), 'GB')
    for t in names + queria:
        n, h = con.execute(f'select count(*), coalesce(sum(hash(t)::hugeint), 0) from main."{t}" t').fetchone()
        if t in ('jurisdiction', 'fiscal_revenue_category'):
            shared.setdefault(t, set()).add((n, str(h)))
        else:
            a, b = total.get(t, (0, 0)); total[t] = (a + n, b + int(h))
    print('ROWS', path, con.execute('select jurisdiction_code, count(*), sum(nodes_row_count), sum(amounts_row_count) from ingestion.tables group by 1 order by 1').fetchall())
    con.close()
for t, (n, h) in sorted(total.items()): print('DIGEST', t, n, h)
for t, v in sorted(shared.items()): print('DIGEST', t, sorted(v))
