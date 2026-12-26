from __future__ import annotations
import json, time, re
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from ingestion.fiscal import manifest, tables
from ingestion.generic.layout import normalize
from ingestion.lib.node_tables import read_rows
from ingestion.paths import PIPELINE


def read_set(arg):
    path, name = arg
    document = json.loads((PIPELINE / path).read_text())
    t = document['target']
    directory = tables.SETS / name
    out = []
    for table in json.loads((directory / tables.INDEX).read_text()):
        if 'nodes' not in table:
            continue
        nodes = read_rows(directory / table['nodes']['object']['file'])
        amounts = read_rows(directory / table['amounts']['object']['file'])
        side = directory / f"{table['table_id']}.text-conservation.json"
        cons = json.loads(side.read_text()) if side.exists() else {}
        priced = {a['node_key'] for a in amounts}
        parents = {n['parent_node_key'] for n in nodes}
        rows = []
        for n in nodes:
            if n['axis_header'] == '注記' or n.get('x0') is None or n.get('physical_page') is None:
                continue
            rows.append((n['physical_page'], round(n['y0'], 1), round(n['y1'], 1), round(n['x0'], 1), round(n['x1'], 1),
                         normalize(n.get('code_text') or ''), normalize(n.get('name_text') or ''), n['axis_header'],
                         n.get('level_header') or '', n['node_key'] in priced, n['node_key'] in parents))
        conversion = next(c for c in document['conversions'] if c['id'] == table['conversion_id'])
        out.append({'j': t['jurisdiction'], 'y': t['fiscal_year'], 'k': t['document_kind'], 'd': document['direction'], 'path': path,
                    't': table['table_id'], 'conv': conversion['converter'].split('/')[-2], 'sha': conversion['inputs'][0]['sha256'],
                    'rows': rows, 'dropped': cons.get('dropped_examples', []), 'invented': cons.get('invented_examples', []),
                    'totals': cons.get('totals', {}), 'reading': cons.get('reading'), 'fixes': len(conversion['options'].get('name_corrections', ()))})
    return out


def load():
    started = time.time()
    found = {p: n for p, n in tables.names(manifest.paths()).items() if n}
    have = tables.restore_all(found, remote=True)
    print(f'sets {len(have)}/{len(found)} in {time.time() - started:.0f}s', flush=True)
    result = []
    with ProcessPoolExecutor() as pool:
        for item in pool.map(read_set, [(p, n) for p, n in found.items() if n in have], chunksize=8):
            result += item
    print(f'tables {len(result)} rows {sum(len(t["rows"]) for t in result)} in {time.time() - started:.0f}s', flush=True)
    return result
