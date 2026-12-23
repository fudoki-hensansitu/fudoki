import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import duckdb

import prepare
from ingestion.lib.table_columns import AMOUNT_COLUMNS, NODE_COLUMNS


class PrepareTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.tables = self.root / 'tables'
        self.tables.mkdir()
        self.target = {'jurisdiction': '131041', 'fiscal_year': 2025, 'document_kind': 'settlement'}
        self.table = {'table_id': 'general-expenditure-detail', 'conversion_id': 'detail', 'account': '一般会計',
                      'notes': [], 'unread_amount_count': 0, 'unresolved_parent_count': 0}
        for kind, columns in [('nodes', NODE_COLUMNS), ('amounts', AMOUNT_COLUMNS)]:
            path = self.tables / f'general-expenditure-detail-{kind}.parquet'
            with duckdb.connect() as con:
                schema = ','.join(f'{c.name} {c.type}' for c in columns)
                con.execute(f'create table raw ({schema})')
                con.execute('insert into raw default values')
                con.execute('copy raw to ? (format parquet)', [str(path)])
            self.table[kind] = {'row_count': 1, 'object': {'file': path.name,
                                'sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'bytes': path.stat().st_size}}
        self.document = {'target': self.target, 'direction': 'expenditure',
                         'conversions': [{'id': 'detail'}]}
        self.dbt = self.root / 'dbt'
        self.dbt.mkdir(parents=True)
        declared = [{'name': 'fixture_' + kind, 'meta': {**self.target, 'direction': 'expenditure',
                     'table_id': self.table['table_id'], 'kind': kind}} for kind in ('nodes', 'amounts')]
        self.declarations = [{'name': 'fiscal_pdf', 'tables': declared}]
        self.warehouse = self.root / 'warehouse.duckdb'
        with duckdb.connect(str(self.warehouse)) as con:
            con.execute('create schema ingestion')
            con.execute("create table ingestion.fixture_nodes as select 'preserved' as marker")

    def load(self, jurisdictions=None):
        original = {'sha256': 'a' * 64, 'download_url': 'https://example.test/original.pdf',
                    'format': 'pdf', 'scope': [{'account': '一般会計'}]}
        with patch.object(prepare, 'DBT', self.dbt), \
             patch.object(prepare.fiscal_inputs, 'declarations', return_value=copy.deepcopy(self.declarations)), \
             patch.object(prepare.manifest, 'read', return_value=dict(self.document)), \
             patch.object(prepare.tables, 'load', return_value=([self.table], self.tables)), \
             patch.object(prepare.manifest, 'resolved_inputs', return_value=[original]), \
             patch.object(prepare.manifest, 'selection_for', return_value={'title': 'original'}), \
             patch.object(prepare.project, 'load', return_value={name: [] for name in prepare.project.SCHEMAS}) as load:
            result = prepare.prepare(self.warehouse, jurisdictions=jurisdictions)
            self.project_load = load
            return result

    def test_project_documents_follow_the_jurisdiction_filter(self):
        self.load()
        self.assertIsNone(self.project_load.call_args.kwargs['jurisdictions'])
        self.load({'131041'})
        self.assertEqual(self.project_load.call_args.kwargs['jurisdictions'], {'131041'})

    def test_missing_conversion_identifies_table(self):
        self.table['conversion_id'] = 'missing'
        with self.assertRaisesRegex(ValueError, 'missing.*general-expenditure-detail'):
            self.load()

    def test_duplicate_pdf_source_stops(self):
        self.declarations *= 2
        with self.assertRaisesRegex(ValueError, 'exactly one fiscal_pdf'):
            self.load()

    def test_columns_and_row_count(self):
        path = self.tables / self.table['nodes']['object']['file']
        with duckdb.connect() as con:
            prepare.inspect(con, path, self.table['nodes'], 'nodes')
            with self.assertRaisesRegex(ValueError, 'Row count'):
                prepare.inspect(con, path, {'row_count': 0}, 'nodes')
            with self.assertRaisesRegex(ValueError, 'columns/types'):
                prepare.inspect(con, path, {'row_count': 0}, 'amounts')

    def test_missing_account_and_nonzero_uncertainties_stop(self):
        for field, value in [('account', ''), ('unread_amount_count', 1), ('unresolved_parent_count', 1)]:
            with self.subTest(field=field):
                previous = self.table[field]
                self.table[field] = value
                with self.assertRaisesRegex(ValueError, 'contract failed'):
                    self.load()
                self.table[field] = previous

    def test_failed_second_input_rolls_back_first_replacement(self):
        self.table['amounts']['row_count'] = 2
        with self.assertRaisesRegex(ValueError, 'Row count'):
            self.load()
        with duckdb.connect(str(self.warehouse)) as con:
            self.assertEqual(con.execute('select marker from ingestion.fixture_nodes').fetchone(), ('preserved',))

    def test_jurisdiction_names_must_be_nfkc(self):
        registry = self.root / 'jurisdictions.json'
        registry.write_text(json.dumps({'jurisdictions': {'132039': {'name': 'ﾑｻｼﾉ市', 'ocdId': 'x'}}}))
        with self.assertRaisesRegex(ValueError, 'NFKC.*132039'):
            prepare.load_jurisdictions(registry)

    def test_success_loads_original_and_metadata(self):
        result = self.load()
        self.assertEqual((result['tables'], result['origins'], result['nodes'], result['amounts']), (1, 1, 1, 1))
        with duckdb.connect(str(self.warehouse)) as con:
            nodes, amounts = con.execute('select nodes_path, amounts_path from ingestion.tables').fetchone()
            self.assertEqual(con.execute('select count(*) from read_parquet(?)', [nodes]).fetchone(), (1,))
            self.assertEqual(con.execute('select count(*) from read_parquet(?)', [amounts]).fetchone(), (1,))
            self.assertEqual(con.execute('select title,sha256 from ingestion.origin').fetchone(), ('original', 'a' * 64))
            self.assertEqual(con.execute('select account_name from ingestion.tables').fetchone(), ('一般会計',))
            registry = json.loads(prepare.JURISDICTIONS.read_text())['jurisdictions']
            self.assertEqual(result['jurisdictions'], len(registry))
            self.assertEqual(con.execute("select name, ocd_id from ingestion.jurisdiction where jurisdiction_code = '132039'").fetchone(),
                             ('武蔵野市', 'ocd-division/country:jp/prefecture:13/city:132039'))
            self.assertEqual(con.execute("select slug, prefecture_slug from ingestion.jurisdiction where jurisdiction_code = '132039'").fetchone(),
                             ('musashino', 'tokyo'))
            self.assertEqual(con.execute("select official_url from ingestion.jurisdiction where jurisdiction_code = '131091'").fetchone(),
                             ('https://www.city.shinagawa.tokyo.jp/',))


if __name__ == '__main__':
    unittest.main()
