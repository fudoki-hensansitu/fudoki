"""D1（fudoki-api）の表の契約を、dbt の yml から読む（ADR 0058）。

D1 の表はすべて dbt の yml に載せる。
- marts の model と seed のうち `config.meta.d1` を持つものは、同期（sync_d1.py）が warehouse から同名・同列で写す表。
- `models/d1/_sources.yml` の source は、dbt を通らず D1 に直接書く表（会議録・論点・運用の表）。

列の並び・型（data_type）・説明・null の可否（not_null の検査）・値の集合（accepted_values）と、表の主キー
（meta.d1.primary_key）を yml だけが持つ。公開が既定で、出さない表は meta.d1.private に理由を書く。
api は同じ yml を build のときに読む（apps/api/src/shared/repository/columns.ts）。生成物は作らない。
"""
from __future__ import annotations

from pathlib import Path

import yaml

PIPELINE = Path(__file__).resolve().parents[1]
DBT = PIPELINE / 'dbt'
# D1 の表を宣言する yml。api の columns.ts が import するものと同じ
YMLS = [*(DBT / f'models/marts/{name}/_models.yml'
          for name in ('jurisdiction', 'fiscal', 'expenditure', 'revenue', 'evaluation', 'project', 'source')),
        DBT / 'seeds/fiscal/_seeds.yml',
        DBT / 'models/d1/_sources.yml']

# yml の data_type と、api・同期が使う型の語彙。DuckDB の整数・小数の型の違いは区別しない
DATA_TYPES = {'varchar': 'string', 'bigint': 'integer', 'double': 'number', 'boolean': 'boolean'}
# warehouse（DuckDB）の型を同じ語彙にする
WAREHOUSE_TYPES = {'VARCHAR': 'string', 'INTEGER': 'integer', 'BIGINT': 'integer', 'HUGEINT': 'integer',
                   'BOOLEAN': 'boolean', 'DOUBLE': 'number', 'FLOAT': 'number'}
# D1（SQLite）の列の型。表は migration（apps/api/migrations）が作り、同期と試験はこの型と D1 の列を照合する
SQL_TYPES = {'string': 'text', 'integer': 'integer', 'boolean': 'integer', 'number': 'real'}

Table = dict  # {'primary_key': str | list[str], 'columns': [...], 'private'?: str}


def _d1(node: dict) -> dict | None:
    return ((node.get('config') or {}).get('meta') or {}).get('d1')


def nodes() -> list[tuple[str, dict]]:
    """D1 の表を宣言した yml の節（'model'・'seed'・'source'）。meta.d1 を持たないものも含む。"""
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
    """D1 の全表（同期が写す表と、直接書く表）。"""
    return {node['name']: spec(node['name'], node) for _, node in nodes() if _d1(node)}


def load() -> dict[str, Table]:
    """同期（sync_d1.py）が warehouse から写す表。出さないかどうかは同期に関わらないので外す（写しの表の定義を変えない）。"""
    out = {}
    for kind, node in nodes():
        if kind != 'source' and _d1(node):
            out[node['name']] = {k: v for k, v in spec(node['name'], node).items() if k != 'private'}
    return out


def private() -> dict[str, str]:
    """出さない表と、その理由。"""
    return {name: t['private'] for name, t in tables().items() if t.get('private')}


def primary_keys(table: Table) -> list[str]:
    key = table['primary_key']
    return [key] if isinstance(key, str) else list(key)


def warehouse_type(table: str, column: str, data_type: str) -> str:
    """DuckDB の型を契約の型にする。対応が無い型は黙って string にせず止める。"""
    if data_type in WAREHOUSE_TYPES:
        return WAREHOUSE_TYPES[data_type]
    if data_type.startswith('DECIMAL'):
        return 'number'
    raise SystemExit(f'{table}.{column}: 対応の無い型 {data_type}（contract.py の WAREHOUSE_TYPES に足す）')


def warehouse_mismatches(con, specs: dict[str, Table]) -> list[str]:
    """warehouse の marts の表の列（名前・型）が yml と違う表。並びは比べない（同期は列を名前で引く）。"""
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
