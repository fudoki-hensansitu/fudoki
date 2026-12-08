from __future__ import annotations

from pathlib import Path

import yaml

PIPELINE = Path(__file__).resolve().parents[1]
DBT = PIPELINE / 'dbt'
YMLS = [*(DBT / f'models/marts/{name}/_models.yml'
          for name in ('jurisdiction', 'fiscal', 'expenditure', 'revenue', 'evaluation', 'project', 'source')),
        DBT / 'seeds/fiscal/_seeds.yml',
        DBT / 'models/d1/_sources.yml']

DATA_TYPES = {'varchar': 'string', 'bigint': 'integer', 'double': 'number', 'boolean': 'boolean'}
WAREHOUSE_TYPES = {'VARCHAR': 'string', 'INTEGER': 'integer', 'BIGINT': 'integer', 'HUGEINT': 'integer',
                   'BOOLEAN': 'boolean', 'DOUBLE': 'number', 'FLOAT': 'number'}
SQL_TYPES = {'string': 'text', 'integer': 'integer', 'boolean': 'integer', 'number': 'real'}

Table = dict


def _d1(node: dict) -> dict | None:
    return ((node.get('config') or {}).get('meta') or {}).get('d1')


def nodes() -> list[tuple[str, dict]]:
    out = []
    for path in YMLS:
        doc = yaml.safe_load(path.read_text(encoding='utf-8'))
        out += [('model', m) for m in doc.get('models', [])]
        out += [('seed', m) for m in doc.get('seeds', [])]
        out += [('source', t) for s in doc.get('sources', []) for t in s.get('tables', [])]
    return out


def column_type(table: str, column: dict) -> str:
    data_type = column.get('data_type')
    if data_type not in DATA_TYPES:
        raise SystemExit(f'{table}.{column["name"]}: data_type が {data_type!r}（{", ".join(DATA_TYPES)} のどれかにする）')
    return DATA_TYPES[data_type]


def accepted_values(column: dict) -> list | None:
    for test in column.get('data_tests') or []:
        if isinstance(test, dict) and 'accepted_values' in test:
            spec = test['accepted_values']
            return spec.get('arguments', spec)['values']
    return None


def spec(name: str, node: dict) -> Table:
    d1 = _d1(node)
    columns = []
    for c in node.get('columns', []):
        column = {'name': c['name'], 'type': column_type(name, c),
                  'nullable': 'not_null' not in (c.get('data_tests') or []), 'description': c.get('description')}
        if (values := accepted_values(c)) is not None:
            column['values'] = values
        columns.append(column)
    out: Table = {'primary_key': d1['primary_key'], 'columns': columns}
    if d1.get('private'):
        out['private'] = d1['private']
    return out


def tables() -> dict[str, Table]:
    return {node['name']: spec(node['name'], node) for _, node in nodes() if _d1(node)}


def load() -> dict[str, Table]:
    out = {}
    for kind, node in nodes():
        if kind != 'source' and _d1(node):
            out[node['name']] = {k: v for k, v in spec(node['name'], node).items() if k != 'private'}
    return out


def private() -> dict[str, str]:
    return {name: t['private'] for name, t in tables().items() if t.get('private')}


def primary_keys(table: Table) -> list[str]:
    key = table['primary_key']
    return [key] if isinstance(key, str) else list(key)


def warehouse_type(table: str, column: str, data_type: str) -> str:
    if data_type in WAREHOUSE_TYPES:
        return WAREHOUSE_TYPES[data_type]
    if data_type.startswith('DECIMAL'):
        return 'number'
    raise SystemExit(f'{table}.{column}: 対応の無い型 {data_type}（contract.py の WAREHOUSE_TYPES に足す）')


def warehouse_mismatches(con, specs: dict[str, Table]) -> list[str]:
    out = []
    for name, table in specs.items():
        rows = con.execute('select column_name, data_type from information_schema.columns '
                           "where table_schema = 'main' and table_name = ?", [name]).fetchall()
        if not rows:
            out.append(f'{name}: warehouse に表が無い')
            continue
        got = {column: warehouse_type(name, column, data_type) for column, data_type in rows}
        want = {c['name']: c['type'] for c in table['columns']}
        if got != want:
            diff = sorted(set(got.items()) ^ set(want.items()))
            out.append(f'{name}: warehouse と yml で列か型が違う {diff}')
    return out
