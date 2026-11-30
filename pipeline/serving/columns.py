"""D1 に写す表の契約と、API が読む `apps/api/src/columns.json` の生成器（ADR 0022）。

D1 の表は marts の表を同名・同列・同順で写したもの。列・順序・型は warehouse の information_schema から、
説明は marts の `_models.yml`（財政・自治体マスタ・事業評価）から引く。warehouse は read_only で開く（構築は dbt:build）。

    bun run --cwd pipeline serving:columns           # columns.json を書き直す
    bun run --cwd pipeline serving:columns -- --check  # 最新かだけ検査する
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import yaml

PIPELINE = Path(__file__).resolve().parents[1]
MODELS = [*(PIPELINE / f'dbt/models/marts/{name}/_models.yml'
            for name in ('jurisdiction', 'fiscal', 'expenditure', 'revenue', 'evaluation', 'project', 'source')),
          # 区分の辞書（判断の seed）も写す。API が款の名前で JOIN する
          PIPELINE / 'dbt/seeds/fiscal/_seeds.yml']
WAREHOUSE = PIPELINE / '.build/warehouse.duckdb'
OUTPUT = PIPELINE.parent / 'apps/api/src/columns.json'

# D1 に写す marts の表（同期の順は sync_d1.TABLE_ORDER）
TABLES = ['jurisdiction',
          'fiscal_origin', 'expenditure', 'expenditure_origin_link', 'expenditure_subject', 'expenditure_detail',
          'expenditure_location',
          'revenue', 'revenue_origin_link', 'revenue_subject', 'revenue_detail', 'revenue_location', 'fiscal_revenue_category',
          'evaluation', 'evaluation_origin', 'evaluation_sheet', 'evaluation_sheet_project', 'evaluation_indicator', 'evaluation_indicator_value',
          'project', 'project_year',
          'source_page_text']
PRIMARY_KEYS = {'jurisdiction': 'jurisdiction_code',
                'expenditure': 'expenditure_id', 'fiscal_origin': 'origin_id', 'expenditure_origin_link': 'link_id',
                'expenditure_subject': 'subject_id', 'expenditure_detail': 'detail_id', 'expenditure_location': 'line_id',
                'revenue': 'revenue_id', 'revenue_origin_link': 'link_id', 'revenue_subject': 'subject_id',
                'revenue_detail': 'detail_id', 'revenue_location': 'line_id', 'fiscal_revenue_category': 'kan_name',
                'evaluation': 'evaluation_id', 'evaluation_origin': 'origin_id', 'evaluation_sheet': 'sheet_id', 'evaluation_sheet_project': 'link_id',
                'evaluation_indicator': 'indicator_id', 'evaluation_indicator_value': 'value_id',
                'project': 'project_id', 'project_year': 'project_year_id',
                'source_page_text': 'page_id'}
# index（docs/prd/aggregate-api/dd.md）。科目は根の下の段・子、内訳は科目の下・子・根の下の事業。
# 科目・内訳は自治体・年度を持たないので（ADR 0047）、根を自治体コードと年度・資料区分で引いてから根の ID で引く
INDEXES = {
    'expenditure': [['jurisdiction_code'], ['fiscal_year', 'document_kind', 'jurisdiction_code']],
    'expenditure_origin_link': [['expenditure_id'], ['origin_id']],
    'expenditure_subject': [['expenditure_id', 'level'], ['parent_subject_id']],
    'expenditure_detail': [['subject_id', 'breakdown', 'depth'], ['parent_detail_id'], ['expenditure_id', 'breakdown']],
    'revenue': [['jurisdiction_code'], ['fiscal_year', 'document_kind', 'jurisdiction_code']],
    'revenue_origin_link': [['revenue_id'], ['origin_id']],
    'revenue_subject': [['revenue_id', 'level'], ['parent_subject_id']],
    'revenue_detail': [['subject_id', 'depth'], ['parent_detail_id'], ['revenue_id']],
    'evaluation': [['jurisdiction_code']],
    'evaluation_origin': [['evaluation_id']],
    'evaluation_sheet': [['evaluation_id'], ['jurisdiction_code', 'fiscal_year']],
    'evaluation_sheet_project': [['sheet_id'], ['project_id', 'fiscal_year']],
    'evaluation_indicator': [['sheet_id']],
    'evaluation_indicator_value': [['indicator_id']],
    'project': [['jurisdiction_code', 'parent_project_id'], ['parent_project_id']],
    'project_year': [['project_id', 'fiscal_year'], ['fiscal_year'], ['initial_expenditure_detail_id'], ['settlement_expenditure_detail_id']],
    'source_page_text': [['sha256', 'page']],
}

TYPES = {'VARCHAR': 'string', 'INTEGER': 'integer', 'BIGINT': 'integer', 'HUGEINT': 'integer', 'BOOLEAN': 'boolean',
         'DOUBLE': 'number', 'FLOAT': 'number'}
SQL_TYPES = {'string': 'text', 'integer': 'integer', 'boolean': 'integer', 'number': 'real'}


def json_type(table: str, column: str, data_type: str) -> str:
    """DuckDB の型を JSON の型にする。対応が無い型は黙って string にせず止める。"""
    if data_type in TYPES:
        return TYPES[data_type]
    if data_type.startswith('DECIMAL'):
        return 'number'
    raise SystemExit(f'{table}.{column}: 対応の無い型 {data_type}（columns.py の TYPES に足す）')


def warehouse_columns(path: Path = WAREHOUSE, con=None) -> dict[str, list[tuple[str, str]]]:
    import duckdb

    own = con is None
    con = con or duckdb.connect(str(path), read_only=True)
    try:
        out = {}
        for table in TABLES:
            rows = con.execute(
                'select column_name, data_type from information_schema.columns '
                "where table_schema = 'main' and table_name = ? order by ordinal_position", [table]).fetchall()
            if not rows:
                raise SystemExit(f'{path} に {table} が無い')
            out[table] = [(name, json_type(table, name, type_)) for name, type_ in rows]
        return out
    finally:
        if own:
            con.close()


def models() -> list[dict]:
    docs = [yaml.safe_load(path.read_text(encoding='utf-8')) for path in MODELS]
    return [m for doc in docs for m in doc.get('models', []) + doc.get('seeds', [])]


def model_descriptions() -> dict[str, dict[str, str | None]]:
    return {m['name']: {c['name']: c.get('description') for c in m.get('columns', [])} for m in models()}


def model_not_null() -> dict[str, set[str]]:
    """data_tests に not_null がある列。"""
    return {m['name']: {c['name'] for c in m.get('columns', []) if 'not_null' in (c.get('data_tests') or [])}
            for m in models()}


def model_accepted_values() -> dict[str, dict[str, list]]:
    """data_tests の accepted_values の値。api の型（model.ts の enum）と照合する。"""
    out: dict[str, dict[str, list]] = {}
    for m in models():
        for c in m.get('columns', []):
            for test in c.get('data_tests') or []:
                if isinstance(test, dict) and 'accepted_values' in test:
                    spec = test['accepted_values']
                    out.setdefault(m['name'], {})[c['name']] = spec.get('arguments', spec)['values']
    return out


def build(columns: dict[str, list[tuple[str, str]]] | None = None) -> dict:
    columns = columns or warehouse_columns()
    descriptions = model_descriptions()
    not_null = model_not_null()
    accepted = model_accepted_values()
    tables = {}
    for table in TABLES:
        spec: dict = {'primary_key': PRIMARY_KEYS[table], 'indexes': INDEXES.get(table, [])}
        spec['columns'] = [{'name': name, 'type': type_, 'nullable': name not in not_null[table],
                            'description': descriptions[table].get(name)}
                           for name, type_ in columns[table]]
        for column in spec['columns']:
            if column['name'] in accepted.get(table, {}):
                column['values'] = accepted[table][column['name']]
        tables[table] = spec
    return {'tables': tables}


def render(columns: dict[str, list[tuple[str, str]]] | None = None) -> str:
    return json.dumps(build(columns), ensure_ascii=False, indent=2) + '\n'


def load(path: Path = OUTPUT) -> dict:
    return json.loads(path.read_text(encoding='utf-8'))['tables']


def create_table_sql(name: str, spec: dict, table_name: str | None = None) -> str:
    """列は NOT NULL を付けない（marts の検査が正で、D1 は写すだけ）。"""
    lines = []
    for column in spec['columns']:
        pk = ' primary key' if column['name'] == spec['primary_key'] else ''
        lines.append(f'  "{column["name"]}" {SQL_TYPES[column["type"]]}{pk}')
    return f'create table "{table_name or name}" (\n' + ',\n'.join(lines) + '\n)'


def index_name(table: str, columns: list[str]) -> str:
    return f'{table}_{"_".join(columns)}'


def create_index_sql(name: str, spec: dict) -> list[str]:
    return [f'create index "{index_name(name, cols)}" on "{name}" ({", ".join(f"{c}" for c in cols)})'
            for cols in spec['indexes']]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--check', action='store_true', help='書かずに、columns.json が最新か検査する')
    args = parser.parse_args()
    text = render()
    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_text(encoding='utf-8') != text:
            print(f'{OUTPUT} が古い。serving:columns で書き直す', file=sys.stderr)
            return 1
        return 0
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(text, encoding='utf-8')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
