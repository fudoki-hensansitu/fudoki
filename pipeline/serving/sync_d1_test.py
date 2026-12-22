import sqlite3
import unittest
import unittest.mock

from serving import contract, sync_d1
from serving.contract_test import migrated


class LiteralTest(unittest.TestCase):
    def test_roundtrip_through_sqlite(self):
        values = ["a'b", "''", 'x"y', 'line\nbreak', '款\\項;--', '', None, True, False, -5, 2**62]
        con = sqlite3.connect(':memory:')
        con.execute('create table t (v)')
        for v in values:
            con.execute(f'insert into t values ({sync_d1.literal(v)})')
        got = [r[0] for r in con.execute('select v from t order by rowid')]
        self.assertEqual(got, [int(v) if isinstance(v, bool) else v for v in values])

    def test_number_roundtrip_through_sqlite(self):
        values = [0.0, 1.5, -2.25, 1e-05, 1.2345678901234567e+20, -3e-7, 123456.789, None, 7]
        con = sqlite3.connect(':memory:')
        con.execute('create table t (v real)')
        for v in values:
            con.execute(f'insert into t values ({sync_d1.literal(v)})')
        self.assertEqual([r[0] for r in con.execute('select v from t order by rowid')], values)

    def test_nan_rejected(self):
        for v in (float('nan'), float('inf')):
            with self.assertRaises(ValueError):
                sync_d1.literal(v)

    def test_nul_rejected(self):
        with self.assertRaises(ValueError):
            sync_d1.literal('a\x00b')


class StatementTest(unittest.TestCase):
    def test_insert_split_by_rows_and_size(self):
        rows = iter([(f'r{i}', i) for i in range(250)])
        stmts = list(sync_d1.insert_statements('t', ['a', 'b'], rows))
        self.assertEqual([s.count('),(') + 1 for s in stmts], [100, 100, 50])
        big = iter([('x' * 30_000, 1), ('y' * 30_000, 2)])
        stmts = list(sync_d1.insert_statements('t', ['a', 'b'], big))
        self.assertEqual(len(stmts), 2)
        self.assertTrue(all(len(s) <= sync_d1.MAX_STATEMENT_BYTES for s in stmts))

    def test_insert_executes_in_sqlite(self):
        con = sqlite3.connect(':memory:')
        con.execute('create table t ("a" text, "b" integer)')
        for s in sync_d1.insert_statements('t', ['a', 'b'], iter([("o'k", None), ('z', 3)])):
            con.execute(s)
        self.assertEqual(con.execute('select * from t order by rowid').fetchall(), [("o'k", None), ('z', 3)])

    def test_pack_respects_batch_size(self):
        stmts = iter(['x' * (sync_d1.MAX_BATCH_BYTES * 2 // 5)] * 5)
        batches = list(sync_d1.pack(stmts))
        self.assertEqual([len(b) for b in batches], [2, 2, 1])


class ByteLimitTest(unittest.TestCase):
    def test_multibyte_rows_split_within_byte_limit(self):
        stmts = list(sync_d1.insert_statements('t', ['s'], iter([('あ' * 1000,)] * 50)))
        self.assertGreater(len(stmts), 1)
        self.assertTrue(all(len(s.encode()) <= sync_d1.MAX_STATEMENT_BYTES for s in stmts))
        self.assertEqual(sum(s.count("'あ") for s in stmts), 50)

    def test_single_oversized_row_stops(self):
        with self.assertRaises(ValueError):
            list(sync_d1.insert_statements('t', ['s'], iter([('あ' * 30_000,)])))

    def test_oversized_row_after_small_row_stops(self):
        with self.assertRaises(ValueError):
            list(sync_d1.insert_statements('t', ['s'], iter([('x',), ('あ' * 40000,)])))

    def test_pack_counts_bytes(self):
        batches = list(sync_d1.pack(iter(['あ' * 200_000] * 3)))
        self.assertEqual([len(b) for b in batches], [1, 1, 1])


class CompareTest(unittest.TestCase):
    names = ['pk', 'sha', 'amt', 'flag']

    def test_equal(self):
        rows = [['a', 'x1', 10, 1], ['b', 'x2', 20, 0]]
        self.assertEqual(sync_d1.compare_rows(self.names, 'pk', rows, [list(r) for r in rows]), [])

    def test_same_length_string_replacement_detected(self):
        got = [['a', 'x1', 10, 1]]
        want = [['a', 'y1', 10, 1]]
        problems = sync_d1.compare_rows(self.names, 'pk', got, want)
        self.assertEqual(len(problems), 1)
        self.assertIn('a.sha', problems[0])

    def test_amount_swap_between_rows_detected(self):
        got = [['a', 'x1', 20, 1], ['b', 'x2', 10, 0]]
        want = [['a', 'x1', 10, 1], ['b', 'x2', 20, 0]]
        self.assertEqual(len(sync_d1.compare_rows(self.names, 'pk', got, want)), 2)

    def test_boolean_swap_detected(self):
        got = [['a', 'x1', 10, 0], ['b', 'x2', 20, 1]]
        want = [['a', 'x1', 10, 1], ['b', 'x2', 20, 0]]
        self.assertEqual(len(sync_d1.compare_rows(self.names, 'pk', got, want)), 2)

    def test_missing_extra_null_and_limit(self):
        want = [['a', 'x1', 10, 1], ['b', None, 20, 0]]
        got = [['b', '', 20, 0], ['c', 'x', 1, 1]]
        problems = sync_d1.compare_rows(self.names, 'pk', got, want)
        self.assertEqual(len(problems), 3)
        self.assertEqual(len(sync_d1.compare_rows(self.names, 'pk', got, want, limit=2)), 2)

    def test_bool_normalized(self):
        self.assertEqual([sync_d1.d1_value(v) for v in (True, False, None, 3, 1.5)], [1, 0, None, 3, 1.5])


class ScopeTest(unittest.TestCase):
    def test_condition_selects_same_rows_in_duckdb_and_sqlite(self):
        import duckdb

        origins = [('o1', '131202'), ('o2', '131091'), ("o'3", "13'x")]
        locations = [('l1', 'o1'), ('l2', 'o2'), ('l3', "o'3"), ('l4', 'o1')]
        d = duckdb.connect()
        q = sqlite3.connect(':memory:')
        for con in (d, q):
            con.execute('create table fiscal_origin (origin_id varchar, jurisdiction_code varchar)')
            con.execute('create table expenditure_location (line_id varchar, origin_id varchar)')
            con.executemany('insert into fiscal_origin values (?, ?)', origins)
            con.executemany('insert into expenditure_location values (?, ?)', locations)
        for scope in (['131202'], ['131202', "13'x"], ['999999']):
            for table, names in (('fiscal_origin', ['origin_id', 'jurisdiction_code']), ('expenditure_location', ['line_id', 'origin_id'])):
                sql = f'select * from {table} where {sync_d1.scope_condition(table, names, scope)} order by 1'
                self.assertEqual(d.execute(sql).fetchall(), q.execute(sql).fetchall())
        sql = 'select line_id from expenditure_location where ' + sync_d1.scope_condition('expenditure_location', ['line_id', 'origin_id'], ['131202'])
        self.assertEqual(sorted(d.execute(sql).fetchall()), [('l1',), ('l4',)])

    def test_every_table_can_be_scoped(self):
        for name, spec in contract.load().items():
            sync_d1.scope_condition(name, [c['name'] for c in spec['columns']], ['131202'])

    def test_ranges_cover_all_keys_in_duckdb_and_sqlite(self):
        import duckdb
        from unittest import mock

        keys = [f'{i:04x}' for i in range(0, 50, 3)]
        d = duckdb.connect()
        d.execute('create table main."t" (jurisdiction_code varchar, k varchar)')
        d.executemany('insert into main."t" values (?, ?)', [('1', k) for k in keys])
        q = sqlite3.connect(':memory:')
        q.execute('create table t (jurisdiction_code text, k text)')
        q.executemany('insert into t values (?, ?)', [('1', k) for k in keys] + [('1', ''), ('1', 'zz'), ('1', '0004')])
        with mock.patch.object(sync_d1, 'RANGE_ROWS', 5):
            ranges = sync_d1.key_ranges(d, 't', 'k')
        self.assertEqual(len(ranges), 4)
        self.assertEqual((ranges[0][0], ranges[-1][1]), (None, None))
        seen = []
        for lo, hi in ranges:
            cond = sync_d1.range_condition('k', lo, hi)
            got = [r[0] for r in q.execute(f'select k from t where {cond} order by k')]
            self.assertEqual([r[0] for r in d.execute(f'select k from t where {cond} order by k').fetchall()], [k for k in got if k in keys])
            seen += got
        self.assertEqual(sorted(seen), sorted(keys + ['', 'zz', '0004']))
        self.assertEqual(sync_d1.key_ranges(d, 't', 'k', " where jurisdiction_code = '9'"), [(None, None)])



class DiffRowsTest(unittest.TestCase):
    names = ['pk', 'v']

    def test_deletes_and_writes(self):
        got = [['a', 1], ['b', 2], ['c', 3]]
        want = [['b', 2], ['c', 30], ['d', 4]]
        self.assertEqual(sync_d1.diff_rows(self.names, 'pk', got, want), (['a'], ['c', 'd']))

    def test_null_and_empty_string_differ(self):
        self.assertEqual(sync_d1.diff_rows(self.names, 'pk', [['a', '']], [['a', None]]), ([], ['a']))

    def test_delete_statements_execute_in_sqlite(self):
        con = sqlite3.connect(':memory:')
        con.execute('create table t (k text primary key)')
        keys = [f"k'{i}" for i in range(1200)]
        con.executemany('insert into t values (?)', [(k,) for k in keys])
        stmts = list(sync_d1.delete_statements('t', 'k', keys[:1100]))
        self.assertEqual(len(stmts), 3)
        for sql in stmts:
            con.execute(sql)
        self.assertEqual(con.execute('select count(*) from t').fetchone()[0], 100)


class FakeD1:

    local = True

    def __init__(self):
        self.con = migrated()
        self.calls = 0
        self.log: list[str] = []

    def batch(self, statements, retries=3):
        self.calls += 1
        out = []
        for s in statements:
            self.log.append(s['sql'])
            cur = self.con.execute(s['sql'])
            out.append({'success': True, 'results': {'rows': [list(r) for r in cur.fetchall()]}})
        return out

    def rows(self, table, key):
        return [list(r) for r in self.con.execute(f'select * from "{table}" order by "{key}"')]

    def writes(self):
        return [s for s in self.log if s.startswith(('insert', 'delete', 'create', 'drop', 'alter')) and '"sync_state"' not in s]

    def ddl(self):
        return [s for s in self.log if s.startswith(('create', 'drop', 'alter')) and '"sync_state"' not in s]


class SyncTest(unittest.TestCase):

    DUCK = {'string': 'varchar', 'integer': 'bigint', 'boolean': 'boolean', 'number': 'double'}

    def setUp(self):
        import duckdb
        from unittest import mock

        self.tables = contract.load()
        self.duck = duckdb.connect()
        for name, spec in self.tables.items():
            cols = ', '.join(f'"{c["name"]}" {self.DUCK[c["type"]]}' for c in spec['columns'])
            self.duck.execute(f'create table main."{name}" ({cols})')
        self.add('jurisdiction', [f'{i:06d}' for i in range(3)])
        self.add('project_year', [f'{i:064x}' for i in range(0, 600, 2)])
        self.d1 = FakeD1()
        patcher = mock.patch.object(sync_d1, 'RANGE_ROWS', 40)
        patcher.start()
        self.addCleanup(patcher.stop)

    def add(self, name, keys, value='x'):
        spec = self.tables[name]
        names = [c['name'] for c in spec['columns']]
        for k in keys:
            row = {n: None for n in names}
            row[spec['primary_key']] = k
            for c in spec['columns']:
                if c['name'] != spec['primary_key'] and c['type'] == 'string':
                    row[c['name']] = value
                    break
            self.duck.execute(f'insert into main."{name}" values ({", ".join("?" for _ in names)})', [row[n] for n in names])

    def line(self, key, origin_id, code):
        expenditure = f'e{code}'
        if not self.duck.execute('select 1 from main."expenditure" where "expenditure_id" = ?', [expenditure]).fetchall():
            self.duck.execute('insert into main."expenditure" ("expenditure_id", "jurisdiction_code") values (?, ?)', [expenditure, code])
        self.duck.execute('insert into main."expenditure_subject" ("subject_id", "expenditure_id") values (?, ?)', [key, expenditure])
        self.duck.execute('insert into main."expenditure_location" ("line_id", "origin_id", "kind") values (?, ?, ?)',
                          [key, origin_id, 'pdf'])

    def sync(self, **kw):
        self.d1.log.clear()
        messages = []
        code = sync_d1.run(self.d1, self.duck, self.tables, False, kw.get('jurisdictions'), messages.append)
        self.assertEqual(code, 0, messages)
        return messages

    def assert_same(self):
        for name, spec in self.tables.items():
            key = spec['primary_key']
            want = [[sync_d1.d1_value(v) for v in r] for r in self.duck.execute(f'select * from main."{name}" order by "{key}"').fetchall()]
            self.assertEqual(self.d1.rows(name, key), want, name)

    def test_first_sync_fills_then_nothing_to_write(self):
        self.sync()
        self.assert_same()
        self.assertEqual(self.d1.ddl(), [])
        self.sync()
        self.assertEqual(self.d1.writes(), [])

    def test_changed_rows_only(self):
        self.sync()
        key = 'project_year_id'
        self.duck.execute(f'delete from main."project_year" where "{key}" = ?', [f'{4:064x}'])
        self.duck.execute(f'update main."project_year" set "project_id" = \'changed\' where "{key}" = ?', [f'{10:064x}'])
        self.add('project_year', [f'{1:064x}', f'{999:064x}'])
        self.sync()
        self.assert_same()
        writes = self.d1.writes()
        self.assertEqual(len(writes), 2, writes)
        self.assertTrue(writes[0].startswith('delete from "project_year"'))
        self.assertEqual(writes[1].count('),(') + 1, 3)

    def test_rows_missing_in_d1_are_refilled(self):
        self.sync()
        self.d1.con.execute('delete from project_year where rowid % 3 = 0')
        self.d1.con.execute("insert into jurisdiction (jurisdiction_code) values ('zzz')")
        self.sync()
        self.assert_same()

    def test_column_difference_stops_before_writing(self):
        self.sync()
        self.add('project_year', [f'{1:064x}'])
        self.d1.con.execute('alter table project_year add column extra text')
        for jurisdictions in (None, ['000001']):
            self.d1.log.clear()
            messages = []
            self.assertEqual(sync_d1.run(self.d1, self.duck, self.tables, False, jurisdictions, messages.append), 1)
            self.assertTrue(any(m.startswith('project_year: D1 の列が dbt の yml と違う') for m in messages), messages)
            self.assertEqual(self.d1.writes(), [])

    def test_index_difference_does_not_stop(self):
        self.sync()
        self.d1.con.execute('drop index "project_year_project_id_fiscal_year"')
        self.add('project_year', [f'{1:064x}'])
        self.sync()
        self.sync(jurisdictions=['000001'])
        self.assert_same()
        self.assertEqual(self.d1.ddl(), [])

    def test_many_changes_are_written_as_diff(self):
        self.sync()
        self.duck.execute('update main."project_year" set "project_id" = \'all\'')
        self.sync()
        self.assert_same()
        self.assertEqual(self.d1.ddl(), [])

    def test_jurisdiction_writes_only_that_jurisdiction(self):
        def origin(key, code, title):
            self.duck.execute('insert into main."fiscal_origin" ("origin_id", "jurisdiction_code", "title") values (?, ?, ?)',
                              [key, code, title])

        origin('a1', '000001', 'x')
        origin('b1', '000002', 'x')
        self.line('la', 'a1', '000001')
        self.line('lb', 'b1', '000002')
        self.sync()
        before = {name: self.d1.rows(name, spec['primary_key']) for name, spec in self.tables.items()}
        for name in self.tables:
            self.duck.execute(f'delete from main."{name}"')
        self.add('jurisdiction', ['000002'], value='changed')
        origin('b1', '000002', 'changed')
        origin('b2', '000002', 'x')
        self.line('lb2', 'b2', '000002')
        messages = self.sync(jurisdictions=['000002'])
        self.assertFalse([s for s in self.d1.writes() if s.startswith(('drop table "', 'alter table', 'create table'))], messages)
        self.assertEqual(self.d1.rows('fiscal_origin', 'origin_id')[0], before['fiscal_origin'][0])
        self.assertEqual([r[0] for r in self.d1.rows('fiscal_origin', 'origin_id')], ['a1', 'b1', 'b2'])
        self.assertEqual([r[0] for r in self.d1.rows('expenditure_location', 'line_id')], ['la', 'lb2'])
        self.assertEqual([r[0] for r in self.d1.rows('jurisdiction', 'jurisdiction_code')], ['000000', '000001', '000002'])
        self.assertEqual(self.d1.rows('project_year', 'project_year_id'), before['project_year'])

    def test_only_listed_tables_are_synced(self):
        self.sync()
        before = {name: self.d1.rows(name, spec['primary_key']) for name, spec in self.tables.items()}
        self.add('jurisdiction', ['000009'], value='new')
        self.duck.execute('insert into main."fiscal_origin" ("origin_id", "jurisdiction_code", "title") values (?, ?, ?)',
                          ['z9', '000009', 'x'])
        self.d1.log.clear()
        messages = []
        only = {'fiscal_origin': self.tables['fiscal_origin']}
        self.assertEqual(sync_d1.run(self.d1, self.duck, only, False, None, messages.append), 0, messages)
        self.assertIn('z9', [r[0] for r in self.d1.rows('fiscal_origin', 'origin_id')])
        for name in self.tables:
            if name != 'fiscal_origin':
                self.assertEqual(self.d1.rows(name, self.tables[name]['primary_key']), before[name], name)

    def test_jurisdiction_sends_no_subquery_to_d1(self):
        self.duck.execute('insert into main."fiscal_origin" ("origin_id", "jurisdiction_code") values (\'o1\', \'000001\'), (\'o2\', \'000002\')')
        self.line('l1', 'o1', '000001')
        self.line('l2', 'o2', '000002')
        self.duck.execute('insert into main."project" ("project_id", "jurisdiction_code") values (\'p1\', \'000001\'), (\'p2\', \'000002\')')
        self.duck.execute('update main."project_year" set "project_id" = case when "project_year_id" < \'%064x\' then \'p1\' else \'p2\' end' % 300)
        self.sync()
        self.duck.execute('update main."project_year" set "project_id" = \'p1\' where "project_id" = \'p2\' and "project_year_id" < \'%064x\'' % 400)
        self.duck.execute('delete from main."expenditure_location" where "line_id" = \'l1\'')
        self.duck.execute('update main."expenditure_location" set "kind" = \'csv\' where "line_id" = \'l2\'')
        messages = self.sync(jurisdictions=['000001'])
        self.assertFalse([s for s in self.d1.log if 'select' in s.split('from', 1)[-1]], messages)
        self.assertEqual([r[0] for r in self.d1.rows('expenditure_location', 'line_id')], ['l2'])
        self.assertEqual(self.d1.rows('expenditure_location', 'line_id')[0][2], 'pdf')
        moved = self.duck.execute('select count(*) from main."project_year" where "project_id" = \'p1\'').fetchone()[0]
        self.assertEqual(self.d1.con.execute('select count(*) from project_year where project_id = \'p1\'').fetchone()[0], moved)

    def test_jurisdiction_stops_on_missing_table(self):
        self.sync()
        self.d1.con.execute('drop table "evaluation"')
        messages = []
        self.assertEqual(sync_d1.run(self.d1, self.duck, self.tables, False, ['000001'], messages.append), 1)
        self.assertTrue(any(m.startswith('evaluation:') for m in messages), messages)

    def test_deletes_children_before_parents(self):
        self.duck.execute('insert into main."fiscal_origin" ("origin_id", "jurisdiction_code") values (\'o1\', \'000001\')')
        self.line('l1', 'o1', '000001')
        self.sync()
        for name in ('expenditure_location', 'expenditure_subject', 'expenditure', 'fiscal_origin'):
            self.duck.execute(f'delete from main."{name}"')
        self.sync(jurisdictions=['000001'])
        deletes = [s for s in self.d1.writes() if s.startswith('delete from')]
        tables = [s.split('"')[1] for s in deletes]
        self.assertLess(tables.index('expenditure_location'), tables.index('expenditure_subject'))
        self.assertLess(tables.index('expenditure_subject'), tables.index('expenditure'))
        self.assertLess(tables.index('expenditure_location'), tables.index('fiscal_origin'))
        self.assertEqual(self.d1.rows('expenditure_location', 'line_id'), [])


class SnapshotSyncTest(SyncTest):

    def setUp(self):
        import duckdb
        import tempfile
        from pathlib import Path

        super().setUp()
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.warehouse = Path(directory.name) / 'warehouse.duckdb'
        self.snapshot_path = Path(directory.name) / 'snapshot' / 'snapshot.duckdb'
        self.duck.execute(f"attach '{self.warehouse}' as w")
        self.duck.execute('copy from database memory to w')
        self.duck.close()
        self.duck = duckdb.connect(str(self.warehouse))
        self.addCleanup(lambda: self.duck.close())

    def sync_snapshot(self, jurisdictions=None, verify_all=False):
        import duckdb

        self.d1.log.clear()
        messages = []
        snapshot = sync_d1.Snapshot(self.snapshot_path, self.tables, verify_all)
        snapshot.attach(self.duck)
        code = sync_d1.run(self.d1, self.duck, self.tables, False, jurisdictions, messages.append, snapshot)
        self.duck.close()
        if code == 0 and snapshot.new_token:
            snapshot.save([self.warehouse], list(self.tables), jurisdictions)
        self.duck = duckdb.connect(str(self.warehouse))
        self.assertEqual(code, 0, messages)
        return messages

    def range_reads(self, table):
        return [s for s in self.d1.log if s.startswith('select') and f'from "{table}" where' in s and ' in (' not in s]

    def assert_snapshot_matches_d1(self):
        import duckdb

        con = duckdb.connect(str(self.snapshot_path), read_only=True)
        try:
            for name, spec in self.tables.items():
                key = spec['primary_key']
                rows = [[sync_d1.d1_value(v) for v in r] for r in con.execute(f'select * from main."{name}" order by "{key}"').fetchall()]
                self.assertEqual(rows, self.d1.rows(name, key), name)
            token = con.execute('select distinct token from main._snapshot').fetchall()
        finally:
            con.close()
        self.assertEqual(token, self.d1.con.execute("select value from sync_state where key = 'snapshot'").fetchall())

    def test_second_sync_compares_with_snapshot_without_reading_d1(self):
        self.sync_snapshot()
        self.assert_snapshot_matches_d1()
        key = 'project_year_id'
        self.duck.execute(f'delete from main."project_year" where "{key}" = ?', [f'{4:064x}'])
        self.duck.execute(f'update main."project_year" set "project_id" = \'changed\' where "{key}" = ?', [f'{10:064x}'])
        self.add('project_year', [f'{1:064x}'])
        messages = self.sync_snapshot()
        self.assert_same()
        self.assert_snapshot_matches_d1()
        self.assertTrue(any(m.startswith('project_year: 消す 1 行・書く 2 行') and '写しと比べた' in m for m in messages), messages)
        self.assertEqual(self.range_reads('project_year'), [])

    def test_sync_without_snapshot_invalidates_it(self):
        self.sync_snapshot()
        self.d1.con.execute('delete from project_year where rowid % 3 = 0')
        self.sync()
        self.d1.con.execute('delete from project_year where rowid % 5 = 0')
        messages = self.sync_snapshot()
        self.assert_same()
        self.assertFalse([m for m in messages if '写しと比べた' in m], messages)
        self.assertTrue(self.range_reads('project_year'))
        self.assert_snapshot_matches_d1()

    def test_failed_sync_leaves_no_token(self):
        self.sync_snapshot()
        self.duck.execute('update main."project_year" set "project_id" = \'all\'')
        from unittest import mock
        with mock.patch.object(sync_d1, 'write_diffs', side_effect=RuntimeError('stopped')):
            with self.assertRaises(RuntimeError):
                self.sync_snapshot()
        self.assertEqual(self.d1.con.execute('select count(*) from sync_state').fetchone()[0], 0)
        messages = self.sync_snapshot()
        self.assertFalse([m for m in messages if '写しと比べた' in m], messages)
        self.assert_same()

    def test_sync_failing_before_writes_keeps_token(self):
        self.sync_snapshot()
        self.add('project_year', [f'{1:064x}'])
        from unittest import mock
        import duckdb
        with mock.patch.object(sync_d1, 'snapshot_diff', side_effect=RuntimeError('D1 CPU')):
            with self.assertRaises(RuntimeError):
                self.sync_snapshot()
        self.duck.close()
        self.duck = duckdb.connect(str(self.warehouse))
        self.assertEqual(self.d1.con.execute('select count(*) from sync_state').fetchone()[0], 1)
        messages = self.sync_snapshot()
        self.assertTrue(any('写しと比べた' in m for m in messages), messages)
        self.assert_same()

    def test_jurisdiction_sync_keeps_snapshot_complete(self):
        self.duck.execute('insert into main."fiscal_origin" ("origin_id", "jurisdiction_code", "title") values (\'a1\', \'000001\', \'x\'), (\'b1\', \'000002\', \'x\')')
        self.duck.execute('insert into main."expenditure_location" ("line_id", "origin_id", "kind") values (\'la\', \'a1\', \'pdf\'), (\'lb\', \'b1\', \'pdf\')')
        self.sync_snapshot()
        for name in self.tables:
            self.duck.execute(f'delete from main."{name}"')
        self.add('jurisdiction', ['000002'], value='changed')
        self.duck.execute('insert into main."fiscal_origin" ("origin_id", "jurisdiction_code", "title") values (\'b2\', \'000002\', \'x\')')
        self.duck.execute('insert into main."expenditure_location" ("line_id", "origin_id", "kind") values (\'lb2\', \'b2\', \'pdf\')')
        messages = self.sync_snapshot(jurisdictions=['000002'])
        self.assertTrue(any('expenditure_location: 消す 1 行・書く 1 行' in m and '写しと比べた' in m for m in messages), messages)
        self.assertEqual([r[0] for r in self.d1.rows('expenditure_location', 'line_id')], ['la', 'lb2'])
        self.assert_snapshot_matches_d1()

    def test_row_moving_into_scope_replaces_snapshot_row(self):
        def page(code):
            self.duck.execute('delete from main."source_page_text" where "page_id" = \'p1\'')
            self.duck.execute('insert into main."source_page_text" ("page_id", "jurisdiction_code") values (\'p1\', ?)', [code])
        page('000001')
        self.sync_snapshot()
        page('000002')
        self.sync_snapshot(jurisdictions=['000002'])
        self.assert_snapshot_matches_d1()
        page('000001')
        self.sync_snapshot()
        self.assert_same()

    def test_verify_all_reads_d1(self):
        self.sync_snapshot()
        self.d1.con.execute('delete from project_year where rowid % 4 = 0')
        messages = self.sync_snapshot(verify_all=True)
        self.assertFalse([m for m in messages if '写しと比べた' in m], messages)
        self.assert_same()
        self.assert_snapshot_matches_d1()


class BatchTest(unittest.TestCase):

    def setUp(self):
        import tempfile
        from pathlib import Path

        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.tables = {'jurisdiction': {'primary_key': 'jurisdiction_code', 'columns': [{'name': 'jurisdiction_code'}, {'name': 'name'}]},
                       'expenditure': {'primary_key': 'expenditure_id', 'columns': [{'name': 'expenditure_id'}, {'name': 'jurisdiction_code'}]}}

    def batch(self, index, expenditures, jurisdictions=(('131016', '千代田区'), ('131024', '中央区'))):
        import duckdb

        path = self.root / f'{index:02}.duckdb'
        with duckdb.connect(str(path)) as con:
            con.execute('create table jurisdiction (jurisdiction_code varchar, name varchar)')
            con.executemany('insert into jurisdiction values (?, ?)', list(jurisdictions))
            con.execute('create table expenditure (expenditure_id varchar, jurisdiction_code varchar)')
            con.executemany('insert into expenditure values (?, ?)', expenditures)
        return path

    def test_batches_read_as_one_with_the_shared_table_once(self):
        paths = [self.batch(0, [('e1', '131016')]), self.batch(1, [('e2', '131024')])]
        con = sync_d1.open_warehouse(paths)
        self.addCleanup(con.close)
        self.assertEqual(sync_d1.batch_problems(con, paths, self.tables), [])
        self.assertEqual(con.execute('select count(*) from main.jurisdiction').fetchone(), (2,))
        self.assertEqual(con.execute('select expenditure_id from main.expenditure order by 1').fetchall(), [('e1',), ('e2',)])

    def test_a_key_in_two_batches_or_a_shared_table_that_differs_stops(self):
        paths = [self.batch(0, [('e1', '131016')]), self.batch(1, [('e1', '131024')], (('131016', '千代田区'),))]
        con = sync_d1.open_warehouse(paths)
        self.addCleanup(con.close)
        problems = sync_d1.batch_problems(con, paths, self.tables)
        self.assertEqual(len(problems), 2, problems)
        self.assertIn('jurisdiction:', problems[0])
        self.assertIn('expenditure:', problems[1])


class MainTest(unittest.TestCase):
    def test_arguments_parse(self):
        with self.assertRaises(SystemExit) as raised, unittest.mock.patch('sys.argv', ['sync_d1', '--help']), \
                unittest.mock.patch('sys.stdout'):
            sync_d1.main()
        self.assertEqual(raised.exception.code, 0)


if __name__ == '__main__':
    unittest.main()
