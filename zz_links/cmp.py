"""usage: cmp.py BASE NEW parquet...   counts continued->new lines and removed project ids per jurisdiction"""
import importlib.util, json, sys, re
from collections import Counter, defaultdict
import duckdb
from pathlib import Path
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'pipeline'))
def load(p):
    spec = importlib.util.spec_from_file_location(p, HERE / f'{p}.py'); m = importlib.util.module_from_spec(spec); sys.modules[p] = m; spec.loader.exec_module(m); return m
COLS = ['detail_id','parent_detail_id','jurisdiction_code','fiscal_year','document_kind','account_name','kan_name','kou_name','moku_name','path','name','print_order','department','subject_id']
def rows(files):
    return duckdb.sql(f"select {','.join(COLS)} from read_parquet({files!r})").fetchall()
def relabel(data, code, rename):
    """rename the 2026 initial lines of one jurisdiction and rebuild their paths"""
    out, h = [], {}
    for r in data:
        if r[2] == code and r[3] == 2026 and r[4] == 'initial': h[r[0]] = list(r)
        else: out.append(r)
    hit = 0
    for r in h.values(): before = r[10]; r[10], r[12] = rename(r[10], r[12]); hit += before != r[10]
    print(code, 'renamed', hit)
    n, label = Counter(), {}
    for r in sorted(h.values(), key=lambda r: r[11]):
        k = (r[1] or r[13], r[10]); n[k] += 1; label[r[0]] = r[10] + (f'#{n[k]}' if n[k] > 1 else '')
    def path(i): return (path(h[i][1]) if h[i][1] else []) + [label[i]]
    for r in h.values(): r[9] = json.dumps(path(r[0]), ensure_ascii=False)
    return out + [tuple(r) for r in h.values()]
STAFF = json.loads((HERE / 'staff.json').read_text())
def as_main(data): return relabel(data, '132276', lambda name, dept: (f'{name}({dept})' if dept else name, ''))
def unstaffed(data): return relabel(data, '132012', lambda name, dept: (STAFF.get(name, name), dept))
def run(name, data):
    if name.endswith('@pub'): name = name[:-4]; data = as_main(data)
    if name.endswith('@staff'): name = name[:-6]; data = unstaffed(data)
    m = load(name)
    cut = 12 if 'department' not in m.Line.__dataclass_fields__ else 13
    return {d: (p, how) for d, p, how in m.link([r[:cut] for r in data])}
if __name__ == '__main__':
    base, new, *files = sys.argv[1:]
    data = rows(files); byid = {r[0]: r for r in data}
    a, b = run(base, data), run(new, data)
    prev = {(r[2], r[3], r[5:9], tuple(re.sub(r'#\d+$', '', x) for x in json.loads(r[9])), r[12]) for r in data}
    table = defaultdict(Counter); listed = []
    for d, r in byid.items():
        j = r[2]; t = table[j]
        t['行'] += 1
        t['ID変化'] += a[d][0] != b[d][0]
        if a[d][1] == 'continued' and b[d][1] == 'new':
            t['切れる'] += 1
            same = (r[2], r[3]-1, r[5:9], tuple(re.sub(r'#\d+$', '', x) for x in json.loads(r[9])), r[12]) in prev
            t['うち同じ'] += same; listed.append((same, *r[2:10], r[12], d, a[d][0], b[d][0]))
        if a[d][1] == 'new' and b[d][1] == 'continued': t['戻る'] += 1
    for name, x, y in (('消えるID', a, b), ('増えるID', b, a)):
        gone = {(byid[d][2], p) for d, (p, _) in x.items()} - {(byid[d][2], p) for d, (p, _) in y.items()}
        for j, _ in gone: table[j][name] += 1
    keys = ['行','ID変化','切れる','うち同じ','戻る','消えるID','増えるID']
    print('code', *keys, sep='\t')
    for j, t in sorted(table.items()):
        if any(t[k] for k in keys[1:]): print(j, *(t[k] for k in keys), sep='\t')
    print('計', *(sum(t[k] for t in table.values()) for k in keys), f'自治体{len(table)}', sep='\t')
    json.dump(sorted(listed, key=str), open(f'cut-{base.replace("@", "_")}-{new}.json', 'w'), ensure_ascii=False, indent=0)
    if '--show' in sys.argv or True:
        for x in sorted(listed, key=str)[:400]: print(*x, sep=' | ')
