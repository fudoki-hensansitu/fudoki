import unittest

from serving import contract, sync_d1

# D1 が自分で持つ表（migration の記録・Cloudflare の内部の表）
D1_INTERNAL = ('d1_migrations', 'sqlite_', '_cf_')
# migration ではなく、書く script が自分で作る表
CREATED_BY_SCRIPT = {'sync_state'}


def migrated():
    """apps/api/migrations を名前の順に当てた SQLite（D1 と同じ）。"""
    import sqlite3

    con = sqlite3.connect(':memory:')
    for path in sorted(MIGRATIONS.glob('*.sql')):
        con.executescript(path.read_text(encoding='utf-8'))
    return con


MIGRATIONS = contract.PIPELINE.parent / 'apps/api/migrations'


class ContractTest(unittest.TestCase):
    def test_ymls_list_every_yml_that_declares_d1(self):
        """YMLS は手で並べた一覧なので、meta.d1 を持つ yml を足して一覧に載せ忘れると、その表は契約から漏れる。
        dbt の yml を全部見て、meta.d1 を持つものが YMLS と同じであり、api の columns.ts の import とも同じことを確かめる。"""
        import re

        import yaml

        def declares_d1(path):
            doc = yaml.safe_load(path.read_text(encoding='utf-8')) or {}
            if not isinstance(doc, dict):
                return False
            nodes = [*doc.get('models', []), *doc.get('seeds', []), *(t for s in doc.get('sources', []) if isinstance(s, dict) for t in s.get('tables', []))]
            return any(isinstance(n, dict) and contract._d1(n) is not None for n in nodes)

        found = {p for p in contract.DBT.glob('**/*.yml') if 'target' not in p.parts and 'dbt_packages' not in p.parts and declares_d1(p)}
        self.assertEqual(sorted(map(str, found)), sorted(map(str, contract.YMLS)), 'meta.d1 を持つ yml と YMLS がずれている')
        columns_ts = (contract.PIPELINE.parent / 'apps/api/src/shared/repository/columns.ts').read_text(encoding='utf-8')
        imported = {(contract.PIPELINE / m).resolve() for m in re.findall(r"from '(?:\.\./)+pipeline/(dbt/[^']+\.yml)'", columns_ts)}
        self.assertEqual(sorted(map(str, imported)), sorted(str(p.resolve()) for p in contract.YMLS), 'api の columns.ts の import と YMLS がずれている')

    def test_every_d1_table_is_declared_in_dbt(self):
        """D1 の表はすべて dbt の yml（marts の model・seed の meta.d1 か、models/d1 の source）に載せる。
        公開が既定なので、載せ忘れた表は「出さない」の宣言も無いまま出てしまう。表を足したらどちらかを選ぶ（ADR 0058）。"""
        con = migrated()
        names = {r[0] for r in con.execute("select name from sqlite_master where type = 'table'")
                 if not r[0].startswith(D1_INTERNAL)}
        con.close()
        declared = contract.tables()
        self.assertEqual(sorted(names - declared.keys()), [], 'migration にあって dbt の yml に無い表')
        self.assertEqual(sorted(declared.keys() - names), sorted(CREATED_BY_SCRIPT), 'dbt の yml にあって migration に無い表')

    def test_migrations_match_declared_columns(self):
        """migration を当てた表の列（並び・型・主キー）が yml と同じ（同期が止まらない・api の型と合う）。"""
        con = migrated()
        for name, table in contract.tables().items():
            if name in CREATED_BY_SCRIPT:
                continue
            got = [[n, (t or '').lower(), pk] for n, t, pk in con.execute(f"select name, type, pk from pragma_table_info('{name}')")]
            keys = contract.primary_keys(table)
            want = [[c['name'], contract.SQL_TYPES[c['type']], keys.index(c['name']) + 1 if c['name'] in keys else 0]
                    for c in table['columns']]
            self.assertEqual(got, want, f'{name}: migration の列が yml と違う')
        con.close()

    def test_synced_tables_match_sync_order(self):
        self.assertEqual(set(contract.load()), set(sync_d1.TABLE_ORDER))
        for name, table in contract.load().items():
            con = migrated()
            got = [list(r) for r in con.execute(f"select name, type, pk from pragma_table_info('{name}')")]
            con.close()
            self.assertTrue(sync_d1.schema_matches(table, got), name)

    def test_columns_are_complete(self):
        for name, table in contract.tables().items():
            names = [c['name'] for c in table['columns']]
            self.assertEqual(len(names), len(set(names)), name)
            for key in contract.primary_keys(table):
                self.assertIn(key, names, f'{name}: 主キー {key} が列に無い')
                self.assertFalse(next(c for c in table['columns'] if c['name'] == key)['nullable'], f'{name}.{key}')
            for column in table['columns']:
                self.assertTrue(column['description'], f'{name}.{column["name"]} に description が無い')

    def test_private_tables_have_reasons(self):
        private = contract.private()
        self.assertIn('source_page_text', private)
        for name, reason in private.items():
            self.assertIsInstance(reason, str, name)
            self.assertTrue(reason.strip(), name)
        # 同期の表の定義（写しの印）には入れない
        self.assertNotIn('private', contract.load()['source_page_text'])

    def test_unknown_data_type_stops(self):
        with self.assertRaises(SystemExit) as e:
            contract.column_type('t', {'name': 'c', 'data_type': 'integer'})
        self.assertIn('t.c', str(e.exception))

    def test_warehouse_type(self):
        for t in ('DOUBLE', 'FLOAT', 'DECIMAL(18,3)'):
            self.assertEqual(contract.warehouse_type('t', 'c', t), 'number')
        for t in ('INTEGER', 'BIGINT', 'HUGEINT'):
            self.assertEqual(contract.warehouse_type('t', 'c', t), 'integer')
        with self.assertRaises(SystemExit) as e:
            contract.warehouse_type('t', 'c', 'TIMESTAMP')
        self.assertIn('t.c', str(e.exception))

    def test_warehouse_mismatches(self):
        import duckdb

        con = duckdb.connect()
        con.execute('create table "jurisdiction" as select * from (values (1)) t(x)')
        spec = {'jurisdiction': contract.load()['jurisdiction']}
        self.assertEqual(len(contract.warehouse_mismatches(con, spec)), 1)
        con.execute('drop table "jurisdiction"')
        cols = ', '.join(f'''null::{ {'string': 'varchar', 'integer': 'integer', 'number': 'double', 'boolean': 'boolean'}[c['type']]} as "{c['name']}"'''
                         for c in reversed(spec['jurisdiction']['columns']))
        con.execute(f'create table "jurisdiction" as select {cols}')
        self.assertEqual(contract.warehouse_mismatches(con, spec), [])
        self.assertEqual(contract.warehouse_mismatches(con, {'nothing': spec['jurisdiction']}), ['nothing: warehouse に表が無い'])


if __name__ == '__main__':
    unittest.main()
