import sqlite3
import unittest
from pathlib import Path
from unittest import mock

from ingestion.minutes.common import Member, member_id
from serving import minutes_d1

MIGRATIONS = Path(minutes_d1.__file__).resolve().parents[2] / minutes_d1.MIGRATIONS


class SqliteD1:
    def __init__(self, migrations: list[Path]):
        self.con = sqlite3.connect(':memory:')
        for path in migrations:
            self.con.executescript(path.read_text(encoding='utf-8'))
        self.calls = 0

    def batch(self, statements: list[dict]) -> list[dict]:
        self.calls += 1
        return [{'success': True, 'results': {'rows': self.con.execute(s['sql']).fetchall()}} for s in statements]


class MemberIdTest(unittest.TestCase):
    def test_member_id_is_uuid5_of_code_and_name(self):
        self.assertEqual(member_id('131024', '青木一郎'), '7f105b4b-95a3-53f4-a208-13d9b1094e65')
        self.assertNotEqual(member_id('131016', '青木一郎'), member_id('131024', '青木一郎'))

    def test_new_members_get_ids_and_old_rows_are_filled(self):
        migrations = sorted(MIGRATIONS.glob('*.sql'))
        d1 = SqliteD1(migrations[:1])
        d1.con.execute("insert into assembly_member (jurisdiction_code, name, surname, given) values ('131024', '青木一郎', '青木', '一郎')")
        for path in migrations[1:]:
            d1.con.executescript(path.read_text(encoding='utf-8'))
        minutes_d1.check_tables(d1)
        d1.batch([{'sql': minutes_d1.member_statement('131016', '山田花子', Member('山田', '花子'))}])
        statements = minutes_d1.member_id_statements(d1)
        self.assertEqual(len(statements), 1)
        with mock.patch.object(minutes_d1, 'BATCH_INTERVAL_SECONDS', 0):
            minutes_d1.write(d1, statements)
        self.assertEqual(minutes_d1.member_id_statements(d1), [])
        rows = d1.con.execute('select jurisdiction_code, name, member_id from assembly_member order by jurisdiction_code').fetchall()
        d1.con.close()
        self.assertEqual(rows, [('131016', '山田花子', member_id('131016', '山田花子')), ('131024', '青木一郎', member_id('131024', '青木一郎'))])


if __name__ == '__main__':
    unittest.main()
