"""D1 に写す表の契約と、API が読む `apps/api/src/columns.json` の生成器（ADR 0022）。

列（名前・型・主キー・説明）だけを持つ。D1 の表と索引の形は `apps/api/migrations` が決める（ADR 0057）。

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
TYPES = {'VARCHAR': 'string', 'INTEGER': 'integer', 'BIGINT': 'integer', 'HUGEINT': 'integer', 'BOOLEAN': 'boolean',
         'DOUBLE': 'number', 'FLOAT': 'number'}
# D1（SQLite）の列の型。表は migration（apps/api/migrations）が作り、sync はこの型と D1 の列を照合する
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
        spec: dict = {'primary_key': PRIMARY_KEYS[table]}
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
