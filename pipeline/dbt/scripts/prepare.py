"""Validate declared PDF and CSV inputs and load them; optionally build the marts."""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

import duckdb

from ingestion.fiscal import manifest, tables
from ingestion.lib.table_columns import AMOUNT_COLUMNS, DEPARTMENT_COLUMN, NODE_COLUMNS
from ingestion.lib.source_inconsistencies import declared_for
from ingestion.project import run as project

import fiscal_inputs

DBT = Path(__file__).resolve().parents[1]
PIPELINE = DBT.parent
JURISDICTIONS = PIPELINE.parent / 'packages/jurisdictions/jurisdictions.json'
PREFECTURES = PIPELINE.parent / 'packages/jurisdictions/prefectures.json'
SELECTIONS = PIPELINE / 'source_selection'


def identifier(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


UNIT_YEN = {'円': 1, '千円': 1000}


def declared_factor(con, paths: dict[str, str], key: tuple) -> int:
    *_, axis, page, code, name = key
    files = [paths['nodes'], paths['amounts']]
    joined = 'select distinct a.unit_text from read_parquet(?) n join read_parquet(?) a using (node_key)'
    query = joined + ' where n.axis_header = ?'
    units = {row[0] for row in con.execute(joined + ' where n.physical_page = ? and n.name_text = ? and n.code_text is not distinct from ?',
                                           [*files, page, name, code]).fetchall()}
    if len(units) != 1:
        units = {row[0] for row in con.execute(query + ' and n.physical_page = ? and n.name_text = ?', [*files, axis, page, name]).fetchall()}
    if not units:
        units = {row[0] for row in con.execute(query, [*files, axis]).fetchall()}
    if len(units) != 1 or next(iter(units)) not in UNIT_YEN:
        raise ValueError(f'Declared inconsistency has no single printed unit: {paths["nodes"]} p{page} {name} {sorted(map(str, units))}')
    return UNIT_YEN[next(iter(units))]


def inspect(con, path: Path, reference: dict, kind: str, amount_column: str | None = None) -> None:
    if kind == 'csv':
        columns = [row[0] for row in con.execute('describe select * from read_parquet(?)', [str(path)]).fetchall()]
        for required in (amount_column, 'source_line_start', 'source_line_end'):
            if required not in columns:
                raise ValueError(f'Missing CSV column {required}: {path}')
    else:
        expected = [NODE_COLUMNS, NODE_COLUMNS + (DEPARTMENT_COLUMN,)] if kind == 'nodes' else [AMOUNT_COLUMNS]
        columns = con.execute('describe select * from read_parquet(?)', [str(path)]).fetchall()
        if [(row[0], row[1]) for row in columns] not in [[(col.name, col.type) for col in cols] for cols in expected]:
            raise ValueError(f'Unexpected {kind} columns/types: {path}')
    count = con.execute('select count(*) from read_parquet(?)', [str(path)]).fetchone()[0]
    if count != reference['row_count']:
        raise ValueError(f'Row count differs: {path}')


def track_origin(origins: dict, target: dict, direction: str, original: dict, document: dict) -> str:
    origin_id = original['sha256']
    selected = manifest.selection_for(document)
    origin = (origin_id, target['jurisdiction'], target['fiscal_year'], target['document_kind'],
              target.get('amendment_number'), selected['title'], original['download_url'],
              original.get('unavailable_since'), original['format'], original['sha256'])
    if origin_id in origins and origins[origin_id] != origin:
        raise ValueError('Original SHA identifies conflicting source targets')
    origins[origin_id] = origin
    return origin_id


def check_sources(declarations: list[dict]) -> None:
    if len([s for s in declarations if s['name'] == 'fiscal_pdf']) != 1:
        raise ValueError('Expected exactly one fiscal_pdf source declaration')
    if len([s for s in declarations if s['name'] == 'fiscal_csv']) > 1:
        raise ValueError('Expected at most one fiscal_csv source declaration')


COPIED = re.compile(r'^j\d{6}_')


def document_key(spec: dict) -> tuple:
    return spec['jurisdiction'], spec['fiscal_year'], spec['document_kind'], spec['direction']


def load_document(documents: dict, spec: dict, *, remote: bool = False) -> tuple[dict, Path]:
    key = document_key(spec)
    if key not in documents:
        target = {k: spec[k] for k in ('jurisdiction', 'fiscal_year', 'document_kind')}
        document = manifest.read(manifest.manifest_path(target, spec['direction']), check_code=False)
        document['tables'], directory = tables.load(document, remote=remote)
        documents[key] = document, directory
    return documents[key]


def original_for(document: dict, table: dict) -> dict:
    conversion = next((c for c in document['conversions'] if c['id'] == table['conversion_id']), None)
    if conversion is None:
        raise ValueError(f'Unknown conversion {table["conversion_id"]} for table {table["table_id"]}')
    inputs = manifest.resolved_inputs(document, conversion)
    if len(inputs) != 1:
        raise ValueError('Each table must have exactly one original file')
    return inputs[0]


def load_jurisdictions(path: Path, selections: Path = SELECTIONS) -> list[tuple[str, str, str, str | None, str, str]]:
    registry = json.loads(path.read_text(encoding='utf-8'))['jurisdictions']
    changed = [code for code, entry in registry.items() if unicodedata.normalize('NFKC', entry['name']) != entry['name']]
    if changed:
        raise ValueError(f'Jurisdiction names must be NFKC-normalized: {sorted(changed)}')
    prefectures = json.loads(PREFECTURES.read_text(encoding='utf-8'))['slugs']

    def official_url(code: str) -> str | None:
        selection = selections / f'{code}.json'
        return json.loads(selection.read_text(encoding='utf-8')).get('official_url') if selection.is_file() else None
    return [(code, entry['name'], entry['ocdId'], official_url(code), entry['slug'], prefectures[code[:2]]) for code, entry in sorted(registry.items())]


def only_jurisdictions(declarations: list[dict], jurisdictions: set[str]) -> list[dict]:
    for source in declarations:
        if source['name'] in ('fiscal_pdf', 'fiscal_csv'):
            source['tables'] = [t for t in source['tables'] if t['meta']['jurisdiction'] in jurisdictions]
    return declarations


def prepare(warehouse: Path, *, remote: bool = False,
            jurisdictions: set[str] | None = None) -> dict:
    declarations = fiscal_inputs.declarations()
    if jurisdictions:
        declarations = only_jurisdictions(declarations, jurisdictions)
    check_sources(declarations)
    pdf_sources = [s for s in declarations if s['name'] == 'fiscal_pdf']
    csv_sources = [s for s in declarations if s['name'] == 'fiscal_csv']
    sources = pdf_sources[0]
    documents, origins, pdf_tables, csv_tables, inconsistencies = {}, {}, [], [], []
    paths: dict[str, dict[str, str]] = {}
    warehouse.parent.mkdir(parents=True, exist_ok=True)
    with duckdb.connect(str(warehouse)) as con:
        con.begin()
        con.execute('create schema if not exists ingestion')
        for (name,) in con.execute("select table_name from information_schema.tables where table_schema = 'ingestion'").fetchall():
            if COPIED.match(name):
                con.execute(f'drop table ingestion.{identifier(name)}')
        for declared in sources['tables']:
            spec = declared['meta']
            target = {k: spec[k] for k in ('jurisdiction', 'fiscal_year', 'document_kind')}
            document, directory = load_document(documents, spec, remote=remote)
            table = next((t for t in document['tables'] if t['table_id'] == spec['table_id']), None)
            if table is None or 'nodes' not in table:
                raise ValueError(f'Missing node table: {declared["name"]}')
            if not table.get('account') or table.get('unread_amount_count') != 0 or table.get('unresolved_parent_count') != 0:
                raise ValueError(f'Account/reading/parent contract failed: {declared["name"]}')
            original = original_for(document, table)
            if table['account'] not in {s['account'] for s in original['scope']}:
                raise ValueError('Account is outside selected original scopes')
            origin_id = track_origin(origins, target, spec['direction'], original, document)
            kind = spec['kind']
            path = directory / table[kind]['object']['file']
            inspect(con, path, table[kind], kind)
            prefix = declared['name'].removesuffix('_' + kind)
            paths.setdefault(prefix, {})[kind] = str(path)
            if kind == 'nodes':
                source_key = manifest.object_key(document, table['table_id']).removesuffix('.parquet')
                for entry in declared_for(document, table['table_id']):
                    inconsistencies.append((prefix, (target['jurisdiction'], target['fiscal_year'], target['document_kind'],
                                            table['account'], entry['axis'], entry.get('page'), entry.get('parent', {}).get('code'),
                                            entry.get('parent', {}).get('name')), entry.get('printed'), entry.get('children_sum')))
                pdf_tables.append((source_key, prefix, target['jurisdiction'],
                               target['fiscal_year'], target['document_kind'], spec['direction'],
                               table['table_id'], table['account'], table.get('division'), origin_id,
                               json.dumps(table['notes'], ensure_ascii=False),
                               table['nodes']['row_count'], table['amounts']['row_count']))
        for csv_source in csv_sources:
            for declared in csv_source['tables']:
                spec = declared['meta']
                target = {k: spec[k] for k in ('jurisdiction', 'fiscal_year', 'document_kind')}
                document, directory = load_document(documents, spec, remote=remote)
                table = next((t for t in document['tables'] if t['table_id'] == spec['table_id']), None)
                if table is None or 'object' not in table:
                    raise ValueError(f'Missing raw CSV table: {declared["name"]}')
                original = original_for(document, table)
                origin_id = track_origin(origins, target, spec['direction'], original, document)
                path = directory / table['object']['file']
                inspect(con, path, table, 'csv', spec['amount_column'])
                columns = {row[0] for row in con.execute('describe select * from read_parquet(?)', [str(path)]).fetchall()}
                account_column = next((c for c in ('01会計', '会計名称') if c in columns), None)
                if account_column is None:
                    raise ValueError(f'CSV without a known account column: {declared["name"]}')
                accounts = [row[0] for row in con.execute(
                    f'select distinct {identifier(account_column)} from read_parquet(?)', [str(path)]).fetchall()]
                stripped = {re.sub(r'^\d+', '', account) for account in accounts}
                scope_accounts = {s['account'] for s in original['scope']}
                if not stripped or not stripped <= scope_accounts:
                    raise ValueError(f'CSV accounts outside selected original scopes: {declared["name"]} {sorted(stripped)}')
                source_key = manifest.object_key(document, table['table_id']).removesuffix('.parquet')
                csv_tables.append((source_key, declared['name'], target['jurisdiction'],
                                   target['fiscal_year'], target['document_kind'], spec['direction'],
                                   table['table_id'], origin_id, table['row_count'],
                                   spec['amount_column'], spec['amount_unit'], str(path),
                                   'numbered' if account_column == '01会計' else 'named'))
        pdf_tables = [(*row, paths[row[1]]['nodes'], paths[row[1]]['amounts']) for row in pdf_tables]
        con.execute('create or replace table ingestion.tables (source_table_key varchar, relation_prefix varchar, jurisdiction_code varchar, fiscal_year integer, document_kind varchar, direction varchar, table_id varchar, account_name varchar, division varchar, origin_id varchar, notes varchar, nodes_row_count bigint, amounts_row_count bigint, nodes_path varchar, amounts_path varchar)')
        if pdf_tables:
            con.executemany('insert into ingestion.tables values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', pdf_tables)
        con.execute('create or replace table ingestion.csv_tables (source_table_key varchar, relation_prefix varchar, jurisdiction_code varchar, fiscal_year integer, document_kind varchar, direction varchar, table_id varchar, origin_id varchar, row_count bigint, amount_column varchar, amount_unit varchar, path varchar, layout varchar)')
        if csv_tables:
            con.executemany('insert into ingestion.csv_tables values (?,?,?,?,?,?,?,?,?,?,?,?,?)', csv_tables)
        con.execute('create or replace table ingestion.source_inconsistencies (jurisdiction_code varchar, fiscal_year integer, document_kind varchar, account_name varchar, axis varchar, page integer, parent_code varchar, parent_name varchar, printed_yen bigint, children_sum_yen bigint)')
        if inconsistencies:
            con.executemany('insert into ingestion.source_inconsistencies values (?,?,?,?,?,?,?,?,?,?)',
                            [(*key, *(None if value is None else value * factor for value in (printed, children)))
                             for key, printed, children, factor in
                             ((key, printed, children, None if printed is None else declared_factor(con, paths[prefix], key))
                              for prefix, key, printed, children in inconsistencies)])
        con.execute('create or replace table ingestion.origin (origin_id varchar, jurisdiction_code varchar, fiscal_year integer, document_kind varchar, amendment_number integer, title varchar, url varchar, url_unavailable_since varchar, format varchar, sha256 varchar)')
        con.executemany('insert into ingestion.origin values (?,?,?,?,?,?,?,?,?,?)', list(origins.values()))
        registry = load_jurisdictions(JURISDICTIONS)
        con.execute('create or replace table ingestion.jurisdiction (jurisdiction_code varchar, name varchar, ocd_id varchar, official_url varchar, '
                    'slug varchar, prefecture_slug varchar)')
        con.executemany('insert into ingestion.jurisdiction values (?,?,?,?,?,?)', registry)
        project_tables = project.load(remote=remote, jurisdictions=jurisdictions or None)
        project.write(con, project_tables)
        con.commit()
    return {'warehouse': str(warehouse), 'tables': len(pdf_tables), 'csv_tables': len(csv_tables),
            'origins': len(origins), 'jurisdictions': len(registry),
            'evaluation_sheets': len(project_tables['project_evaluation_sheet']),
            'nodes': sum(t[11] for t in pdf_tables), 'amounts': sum(t[12] for t in pdf_tables)}


def print_stored_failures(warehouse: Path, limit: int = 100) -> None:
    try:
        with duckdb.connect(str(warehouse), read_only=True) as con:
            tables = con.execute(
                "select table_schema, table_name from information_schema.tables where table_schema like '%dbt_test__audit' order by 1, 2"
            ).fetchall()
            for schema, table in tables:
                rows = con.execute(f'select * from {identifier(schema)}.{identifier(table)} limit {limit}').fetchall()
                print(f'dbt test failures {table}: {len(rows)} rows shown', file=sys.stderr)
                for row in rows:
                    print('  ', row, file=sys.stderr)
    except Exception as error:
        print(f'could not read stored dbt test failures: {error}', file=sys.stderr)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--remote', action='store_true', help='Restore missing converted tables from R2 (read only)')
    parser.add_argument('--build', action='store_true', help='Build and test the fiscal (expenditure and revenue) marts after preparation')
    parser.add_argument('--jurisdiction', action='append', metavar='CODE',
                        help='Load only these jurisdictions\' fiscal tables (repeatable), for serving:sync --jurisdiction')
    parser.add_argument('--build-dir', type=Path, default=PIPELINE / '.build', help='warehouse.duckdb と dbt の出力を置く dir（既定は pipeline/.build）')
    args = parser.parse_args()
    build_dir = args.build_dir.resolve()
    warehouse = build_dir / 'warehouse.duckdb'
    result = prepare(warehouse, remote=args.remote, jurisdictions=set(args.jurisdiction or []))
    if args.build:
        built = subprocess.run(['dbt', 'build', '--project-dir', str(DBT), '--profiles-dir', str(DBT),
                                '--target-path', str(build_dir / 'dbt'), '--log-path', str(build_dir / 'logs'),
                                '--select', 'marts.expenditure+', '+marts.expenditure', '+marts.revenue', '+marts.fiscal', 'fiscal_revenue_category', '+jurisdiction',
                                'evaluation_settled_exception', 'fiscal_account_imbalance', 'fiscal_subject_excerpt', 'fiscal_kou_name_identity', '+marts.evaluation', '+marts.project', '+marts.source',
                                *(['--vars', json.dumps({'only_jurisdictions': sorted(args.jurisdiction)})] if args.jurisdiction else [])],
                               cwd=DBT, env={**os.environ, 'FUDOKI_BUILD_DIR': str(build_dir)}, stdout=sys.stderr, check=False)
        if built.returncode:
            print_stored_failures(warehouse)
            raise subprocess.CalledProcessError(built.returncode, built.args)
        result['dbt_build'] = 'passed'
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
