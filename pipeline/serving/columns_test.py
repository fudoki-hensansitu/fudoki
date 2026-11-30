import unittest

import yaml

from serving import columns


class ColumnsTest(unittest.TestCase):
    def test_columns_json_matches_models_yml_order_and_set(self):
        """warehouse が無い環境でも、yml の列集合・説明・nullable と JSON を比べる。"""
        tables = columns.load()
        descriptions = columns.model_descriptions()
        not_null = columns.model_not_null()
        self.assertEqual(set(tables), set(columns.TABLES))
        for table, spec in tables.items():
            names = [c['name'] for c in spec['columns']]
            self.assertEqual(set(names), set(descriptions[table]), table)
            self.assertIn(spec['primary_key'], names)
            self.assertFalse(next(c for c in spec['columns'] if c['name'] == spec['primary_key'])['nullable'])
            for column in spec['columns']:
                self.assertTrue(column['description'], f'{table}.{column["name"]} に description が無い')
                self.assertEqual(column['description'], descriptions[table].get(column['name']))
                self.assertEqual(column['nullable'], column['name'] not in not_null[table])

    def test_columns_json_is_current_when_warehouse_exists(self):
        if not columns.WAREHOUSE.exists():
            self.skipTest('warehouse が無い')
        self.assertEqual(columns.OUTPUT.read_text(encoding='utf-8'), columns.render())

    def test_no_public_marker_in_models_yml(self):
        models = columns.models()
        for model in models:
            self.assertNotIn('public', (model.get('meta') or {}))

    def test_json_type(self):
        for t in ('DOUBLE', 'FLOAT', 'DECIMAL(18,3)'):
            self.assertEqual(columns.json_type('t', 'c', t), 'number')
        with self.assertRaises(SystemExit) as e:
            columns.json_type('t', 'c', 'TIMESTAMP')
        self.assertIn('t.c', str(e.exception))
        self.assertEqual(columns.SQL_TYPES['number'], 'real')

    def test_migrations_create_columns_json_tables(self):
        """apps/api/migrations を素の SQLite に当てた表の列が columns.json と同じ（同期が止まらない）。"""
        from serving import sync_d1

        con = migrated()
        tables = columns.load()
        for name, spec in tables.items():
            got = [list(r) for r in con.execute(f"select name, type, pk from pragma_table_info('{name}')")]
            self.assertTrue(sync_d1.schema_matches(spec, got), f'{name}: migration の列が columns.json と違う')
        con.close()


def migrated():
    """apps/api/migrations を名前の順に当てた SQLite（D1 と同じ）。"""
    import sqlite3

    con = sqlite3.connect(':memory:')
    for path in sorted(MIGRATIONS.glob('*.sql')):
        con.executescript(path.read_text(encoding='utf-8'))
    return con


MIGRATIONS = columns.PIPELINE.parent / 'apps/api/migrations'


if __name__ == '__main__':
    unittest.main()
