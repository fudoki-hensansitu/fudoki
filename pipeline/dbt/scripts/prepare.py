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
import yaml

from ingestion.fiscal import manifest
from ingestion.fiscal import storage
from ingestion.fiscal.storage import fetch, verify
from ingestion.lib.table_columns import AMOUNT_COLUMNS, DEPARTMENT_COLUMN, NODE_COLUMNS
from ingestion.lib.source_inconsistencies import declared_for
from ingestion.project import run as project

import fiscal_inputs

DBT = Path(__file__).resolve().parents[1]
PIPELINE = DBT.parent
JURISDICTIONS = PIPELINE.parent / 'packages/jurisdictions/jurisdictions.json'
SELECTIONS = PIPELINE / 'source_selection'


PENDING_ENV = 'INGESTION_PENDING_RECEIPTS'


def pending_receipts() -> dict[str, dict]:
    path = os.environ.get(PENDING_ENV)
    return json.loads(Path(path).read_text()) if path and Path(path).is_file() else {}


def identifier(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def candidate_root(candidate: Path | None, target: dict, direction: str) -> Path | None:
    if candidate is None:
        return None
    nested = candidate / target['jurisdiction'] / str(target['fiscal_year']) / manifest.document_slot(target) / direction
    legacy = candidate / target['jurisdiction']
    return next((p for p in (nested, legacy) if (p / 'manifest.json').is_file()), None)


def input_path(document: dict, table: dict, kind: str, candidate: Path | None,
               *, remote: bool = False) -> Path:
    reference = table[kind]['object'] if kind in ('nodes', 'amounts') else table['object']
    root = candidate_root(candidate, document['target'], document['direction'])
    if root is None:
        return fetch(reference, remote=remote)
    path = root / f'{table["table_id"]}-{kind}.parquet'
    verify(path, reference)
    return path


UNIT_YEN = {'円': 1, '千円': 1000}


def declared_factor(con, nodes: str, key: tuple) -> int:
    amounts = nodes.removesuffix('_nodes') + '_amounts'
    *_, axis, page, code, name = key
    joined = f'select distinct a.unit_text from ingestion.{identifier(nodes)} n join ingestion.{identifier(amounts)} a using (node_key)'
    query = joined + ' where n.axis_header = ?'
    units = {row[0] for row in con.execute(joined + ' where n.physical_page = ? and n.name_text = ? and n.code_text is not distinct from ?',
                                           [page, name, code]).fetchall()}
    if len(units) != 1:
        units = {row[0] for row in con.execute(query + ' and n.physical_page = ? and n.name_text = ?', [axis, page, name]).fetchall()}
    if not units:
        units = {row[0] for row in con.execute(query, [axis]).fetchall()}
    if len(units) != 1 or next(iter(units)) not in UNIT_YEN:
        raise ValueError(f'Declared inconsistency has no single printed unit: {nodes} p{page} {name} {sorted(map(str, units))}')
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
    choice = selected['candidates'][0]
    origin = (origin_id, target['jurisdiction'], target['fiscal_year'], target['document_kind'],
              target.get('amendment_number'), choice['title'], original['download_url'],
              original['format'], original['sha256'])
    if origin_id in origins and origins[origin_id] != origin:
        raise ValueError('Original SHA identifies conflicting source targets')
    origins[origin_id] = origin
    return origin_id


def write_relations(declarations: list[dict]) -> None:
    pdf = [s for s in declarations if s['name'] == 'fiscal_pdf']
    if len(pdf) != 1:
        raise ValueError('Expected exactly one fiscal_pdf source declaration')
    write_macro('fiscal_pdf_relations',
                sorted(t['name'].removesuffix('_nodes') for t in pdf[0]['tables']
                       if t['meta']['kind'] == 'nodes'))
    csv = [s for s in declarations if s['name'] == 'fiscal_csv']
    if len(csv) > 1:
        raise ValueError('Expected at most one fiscal_csv source declaration')
    write_macro('fiscal_csv_relations',
                sorted(({'relation': t['name'], 'direction': t['meta']['direction'],
                         'amount_column': t['meta']['amount_column']}
                        for t in csv[0]['tables']), key=lambda r: r['relation']) if csv else [])


def write_macro(macro_name: str, relations: list[str]) -> None:
    macro = DBT / f'macros/{macro_name}.sql'
    macro.parent.mkdir(parents=True, exist_ok=True)
    macro.write_text('-- Generated by scripts/prepare.py from the ingestion management JSONs (scripts/fiscal_inputs.py).\n'
                     '{% macro ' + macro_name + '() %}\n'
                     '    {{ return(' + json.dumps(relations) + ') }}\n'
                     '{% endmacro %}\n')


def document_key(spec: dict) -> tuple:
    return spec['jurisdiction'], spec['fiscal_year'], spec['document_kind'], spec['direction']


def load_document(documents: dict, spec: dict, candidate: Path | None, *, receipts: dict[str, dict],
                  skipped: list[str] | None = None, left_tables: set | None = None) -> dict:
    target = {k: spec[k] for k in ('jurisdiction', 'fiscal_year', 'document_kind')}
    key = document_key(spec)
    if key not in documents:
        root = candidate_root(candidate, target, spec['direction'])
        path = root / 'manifest.json' if root else manifest.manifest_path(target, spec['direction'])
        if root:
            document = manifest.validate(json.loads(path.read_text()), check_code=False)
        else:
            document = storage.attach(manifest.read(path, check_code=False), receipts)
            conversions = {conversion['id']: conversion for conversion in document['conversions']}
            for table in document['tables']:
                declaration = manifest.declaration(document, conversions[table['conversion_id']])
                if table.get('declaration', declaration) != declaration:
                    raise ValueError(f'{path}: {table["table_id"]} is stored under another declaration '
                                     '(its ingestion:store has not succeeded since the declaration changed)')
            stored = {table['table_id'] for table in document['tables']}
            left_out = [table['table_id'] for conversion in document['conversions']
                        for table in conversion['expected_tables'] if table['table_id'] not in stored]
            if left_out and skipped is not None:
                skipped.append(f'{path.relative_to(PIPELINE)}: {", ".join(left_out)}')
            if left_tables is not None:
                left_tables.update((key, ident) for ident in left_out)
        if document['target'] != target or document['direction'] != spec['direction']:
            raise ValueError(f'Manifest target differs: {path}')
        documents[key] = document
    return documents[key]


def original_for(document: dict, table: dict) -> dict:
    conversion = next((c for c in document['conversions'] if c['id'] == table['conversion_id']), None)
    if conversion is None:
        raise ValueError(f'Unknown conversion {table["conversion_id"]} for table {table["table_id"]}')
    inputs = manifest.resolved_inputs(document, conversion)
    if len(inputs) != 1:
        raise ValueError('Each table must have exactly one original file')
    return inputs[0]


def load_jurisdictions(path: Path, selections: Path = SELECTIONS) -> list[tuple[str, str, str, str | None]]:
    registry = json.loads(path.read_text(encoding='utf-8'))['jurisdictions']
    changed = [code for code, entry in registry.items() if unicodedata.normalize('NFKC', entry['name']) != entry['name']]
    if changed:
        raise ValueError(f'Jurisdiction names must be NFKC-normalized: {sorted(changed)}')
    def official_url(code: str) -> str | None:
        selection = selections / f'{code}.json'
        return json.loads(selection.read_text(encoding='utf-8')).get('official_url') if selection.is_file() else None
    return [(code, entry['name'], entry['ocdId'], official_url(code)) for code, entry in sorted(registry.items())]


def only_jurisdictions(declarations: list[dict], jurisdictions: set[str]) -> list[dict]:
    for source in declarations:
        if source['name'] in ('fiscal_pdf', 'fiscal_csv'):
            source['tables'] = [t for t in source['tables'] if t['meta']['jurisdiction'] in jurisdictions]
    return declarations


def prepare(warehouse: Path, candidate: Path | None = None, *, remote: bool = False,
            jurisdictions: set[str] | None = None) -> dict:
    declarations = fiscal_inputs.declarations()
    if jurisdictions:
        declarations = only_jurisdictions(declarations, jurisdictions)
    write_relations(declarations)
    receipts = {**(storage.read_receipts() or {}), **pending_receipts()}
    skipped: list[str] = []
    left_out: set[str] = set()
    left_tables: set[tuple] = set()
    provided = set(candidate.rglob('manifest.json')) if candidate is not None else set()
    if candidate is not None and not provided:
        raise ValueError('Candidate directory contains no manifest.json')
    pdf_sources = [s for s in declarations if s['name'] == 'fiscal_pdf']
    csv_sources = [s for s in declarations if s['name'] == 'fiscal_csv']
    sources = pdf_sources[0]
    documents, origins, tables, csv_tables, inconsistencies = {}, {}, [], [], []
    warehouse.parent.mkdir(parents=True, exist_ok=True)
    with duckdb.connect(str(warehouse)) as con:
        con.begin()
        con.execute('create schema if not exists ingestion')
        for declared in sources['tables']:
            spec = declared['meta']
            target = {k: spec[k] for k in ('jurisdiction', 'fiscal_year', 'document_kind')}
            document = load_document(documents, spec, candidate, receipts=receipts, skipped=skipped,
                                     left_tables=left_tables)
            if (document_key(spec), spec['table_id']) in left_tables:
                left_out.add(declared['name'])
                continue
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
            path = input_path(document, table, kind, candidate, remote=remote)
            inspect(con, path, table[kind], kind)
            con.execute(f'create or replace table ingestion.{identifier(declared["name"])} as select * from read_parquet(?)', [str(path)])
            if kind == 'nodes':
                con.execute(f'alter table ingestion.{identifier(declared["name"])} add column if not exists department_text varchar')
            if kind == 'nodes':
                source_key = manifest.object_key(document, table['table_id']).removesuffix('.parquet')
                for entry in declared_for(document, table['table_id']):
                    inconsistencies.append((declared['name'], (target['jurisdiction'], target['fiscal_year'], target['document_kind'],
                                            table['account'], entry['axis'], entry.get('page'), entry.get('parent', {}).get('code'),
                                            entry.get('parent', {}).get('name')), entry.get('printed'), entry.get('children_sum')))
                tables.append((source_key, declared['name'].removesuffix('_nodes'), target['jurisdiction'],
                               target['fiscal_year'], target['document_kind'], spec['direction'],
                               table['table_id'], table['account'], table.get('division'), origin_id,
                               json.dumps(table['notes'], ensure_ascii=False),
                               table['nodes']['row_count'], table['amounts']['row_count']))
        for csv_source in csv_sources:
            for declared in csv_source['tables']:
                spec = declared['meta']
                target = {k: spec[k] for k in ('jurisdiction', 'fiscal_year', 'document_kind')}
                document = load_document(documents, spec, candidate, receipts=receipts, skipped=skipped,
                                         left_tables=left_tables)
                if (document_key(spec), spec['table_id']) in left_tables:
                    left_out.add(declared['name'])
                    continue
                table = next((t for t in document['tables'] if t['table_id'] == spec['table_id']), None)
                if table is None or 'object' not in table:
                    raise ValueError(f'Missing raw CSV table: {declared["name"]}')
                original = original_for(document, table)
                origin_id = track_origin(origins, target, spec['direction'], original, document)
                path = input_path(document, table, 'csv', candidate, remote=remote)
                inspect(con, path, table, 'csv', spec['amount_column'])
                con.execute(f'create or replace table ingestion.{identifier(declared["name"])} as select * from read_parquet(?)', [str(path)])
                columns = {row[0] for row in con.execute(f'describe ingestion.{identifier(declared["name"])}').fetchall()}
                account_column = next((c for c in ('01会計', '会計名称') if c in columns), None)
                if account_column is None:
                    raise ValueError(f'CSV without a known account column: {declared["name"]}')
                accounts = [row[0] for row in con.execute(
                    f'select distinct {identifier(account_column)} from ingestion.{identifier(declared["name"])}').fetchall()]
                stripped = {re.sub(r'^\d+', '', account) for account in accounts}
                scope_accounts = {s['account'] for s in original['scope']}
                if not stripped or not stripped <= scope_accounts:
                    raise ValueError(f'CSV accounts outside selected original scopes: {declared["name"]} {sorted(stripped)}')
                source_key = manifest.object_key(document, table['table_id']).removesuffix('.parquet')
                csv_tables.append((source_key, declared['name'], target['jurisdiction'],
                                   target['fiscal_year'], target['document_kind'], spec['direction'],
                                   table['table_id'], origin_id, table['row_count'],
                                   spec['amount_column'], spec['amount_unit']))
        con.execute('create or replace table ingestion.tables (source_table_key varchar, relation_prefix varchar, jurisdiction_code varchar, fiscal_year integer, document_kind varchar, direction varchar, table_id varchar, account_name varchar, division varchar, origin_id varchar, notes varchar, nodes_row_count bigint, amounts_row_count bigint)')
        con.executemany('insert into ingestion.tables values (?,?,?,?,?,?,?,?,?,?,?,?,?)', tables)
        con.execute('create or replace table ingestion.csv_tables (source_table_key varchar, relation_prefix varchar, jurisdiction_code varchar, fiscal_year integer, document_kind varchar, direction varchar, table_id varchar, origin_id varchar, row_count bigint, amount_column varchar, amount_unit varchar)')
        if csv_tables:
            con.executemany('insert into ingestion.csv_tables values (?,?,?,?,?,?,?,?,?,?,?)', csv_tables)
        con.execute('create or replace table ingestion.source_inconsistencies (jurisdiction_code varchar, fiscal_year integer, document_kind varchar, account_name varchar, axis varchar, page integer, parent_code varchar, parent_name varchar, printed_yen bigint, children_sum_yen bigint)')
        if inconsistencies:
            con.executemany('insert into ingestion.source_inconsistencies values (?,?,?,?,?,?,?,?,?,?)',
                            [(*key, *(None if value is None else value * factor for value in (printed, children)))
                             for key, printed, children, factor in
                             ((key, printed, children, None if printed is None else declared_factor(con, nodes, key))
                              for nodes, key, printed, children in inconsistencies)])
        con.execute('create or replace table ingestion.origin (origin_id varchar, jurisdiction_code varchar, fiscal_year integer, document_kind varchar, amendment_number integer, title varchar, url varchar, format varchar, sha256 varchar)')
        con.executemany('insert into ingestion.origin values (?,?,?,?,?,?,?,?,?)', list(origins.values()))
        registry = load_jurisdictions(JURISDICTIONS)
        con.execute('create or replace table ingestion.jurisdiction (jurisdiction_code varchar, name varchar, ocd_id varchar, official_url varchar)')
        con.executemany('insert into ingestion.jurisdiction values (?,?,?,?)', registry)
        project_tables = project.load(remote=remote, jurisdictions=jurisdictions or None)
        project.write(con, project_tables)
        used = {root / 'manifest.json' for document in documents.values()
                if (root := candidate_root(candidate, document['target'], document['direction'])) is not None}
        if provided - used:
            raise ValueError(f'Unused candidate manifests: {sorted(str(p) for p in provided - used)}')
        con.commit()
    if left_out:
        write_relations([{**source, 'tables': [t for t in source['tables'] if t['name'] not in left_out]}
                         if source['name'] in ('fiscal_pdf', 'fiscal_csv') else source for source in declarations])
    return {'warehouse': str(warehouse), 'tables': len(tables), 'csv_tables': len(csv_tables),
            'not_stored': skipped,
            'origins': len(origins), 'jurisdictions': len(registry),
            'evaluation_sheets': len(project_tables['project_evaluation_sheet']),
            'nodes': sum(t[-2] for t in tables), 'amounts': sum(t[-1] for t in tables)}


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
    parser.add_argument('--candidate-dir', type=Path,
                        help='Overlay candidates at jurisdiction/year/document-slot/direction/manifest.json '
                             '(legacy jurisdiction/manifest.json also supported); other targets use cached saved objects')
    parser.add_argument('--remote', action='store_true', help='Restore missing saved objects with cf (read only)')
    parser.add_argument('--build', action='store_true', help='Build and test the fiscal (expenditure and revenue) marts after preparation')
    parser.add_argument('--jurisdiction', action='append', metavar='CODE',
                        help='Load only these jurisdictions\' fiscal tables (repeatable), for serving:sync --jurisdiction')
    args = parser.parse_args()
    profile = yaml.safe_load((DBT / 'profiles.yml').read_text())['fudoki']['outputs']['dev']
    warehouse = (DBT / profile['path']).resolve()
    candidate = args.candidate_dir.resolve() if args.candidate_dir else None
    result = prepare(warehouse, candidate, remote=args.remote, jurisdictions=set(args.jurisdiction or []))
    if args.build:
        built = subprocess.run(['dbt', 'build', '--full-refresh', '--project-dir', str(DBT), '--profiles-dir', str(DBT),
                                '--select', 'marts.expenditure+', '+marts.expenditure', '+marts.revenue', '+marts.fiscal', 'fiscal_revenue_category', '+jurisdiction',
                                'cofog_master', 'evaluation_settled_exception', '+marts.evaluation', '+marts.project', '+marts.source',
                                *(['--vars', json.dumps({'only_jurisdictions': sorted(args.jurisdiction)})] if args.jurisdiction else [])],
                               cwd=DBT, stdout=sys.stderr, check=False)
        if built.returncode:
            print_stored_failures(warehouse)
            raise subprocess.CalledProcessError(built.returncode, built.args)
        result['dbt_build'] = 'passed'
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
