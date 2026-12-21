import hashlib
import json
import sqlite3
import threading
import unittest
from pathlib import Path
from unittest import mock

from serving import reid_d1
from shared.ids import uuid_of

MIGRATIONS = Path(__file__).resolve().parents[2] / 'apps/api/migrations'


def old(*material: object) -> str:
    return hashlib.sha256(json.dumps([str(m) for m in material], separators=(',', ':')).encode()).hexdigest()


class SqliteD1:
    def __init__(self) -> None:
        self.con = sqlite3.connect(':memory:', check_same_thread=False)
        self.lock = threading.Lock()
        for path in sorted(MIGRATIONS.glob('*.sql')):
            self.con.executescript(path.read_text())
        self.con.execute('create table if not exists "sync_state" ("key" text primary key, "value" text not null)')
        self.calls = 0

    def batch(self, statements: list[dict]) -> list[dict]:
        with self.lock:
            self.calls += 1
            return [{'success': True, 'results': {'rows': [list(r) for r in self.con.execute(s['sql']).fetchall()]}}
                    for s in statements]

    def insert(self, table: str, **row: object) -> None:
        self.con.execute(f'insert into "{table}" ({", ".join(row)}) values ({", ".join("?" * len(row))})', list(row.values()))

    def one(self, sql: str) -> tuple:
        return self.con.execute(sql).fetchone()


class ReidTest(unittest.TestCase):
    def setUp(self) -> None:
        d1 = self.d1 = SqliteD1()
        self.expenditure, self.origin = old('131229', 2024, 'initial', '', '一般会計'), 'o' * 64
        self.subject, self.node = old('initial', '', 'n1'), old('n1')
        self.details = [old('initial', '', f'd{i}') for i in range(7)]
        self.project = old('project', '131229')
        d1.insert('expenditure', expenditure_id=self.expenditure, jurisdiction_code='131229', fiscal_year=2024,
                  document_kind='initial', account_name='一般会計', account_kind='general')
        d1.insert('expenditure_origin_link', link_id=old(self.expenditure, self.origin), expenditure_id=self.expenditure,
                  origin_id=self.origin)
        d1.insert('expenditure_subject', subject_id=self.subject, node_key=self.node, expenditure_id=self.expenditure,
                  level='kan', name='総務費', origin_id=self.origin)
        for i, detail in enumerate(self.details):
            d1.insert('expenditure_detail', detail_id=detail, node_key=old(f'dn{i}'), subject_id=self.subject,
                      parent_detail_id=self.details[0] if i else None, expenditure_id=self.expenditure,
                      breakdown='project', depth=2 if i else 1, node_kind='事業', name=f'事業{i}', origin_id=self.origin)
        d1.insert('project', project_id=self.project, jurisdiction_code='131229', first_year=2024, last_year=2024)
        d1.insert('project_year', project_year_id=old('project_year', self.project, 2024), project_id=self.project,
                  fiscal_year=2024, initial_expenditure_detail_id=self.details[0])
        d1.insert('sync_state', key='snapshot', value='token')
        d1.con.execute("update control set value = 'off' where key = 'serving'")
        self.addCleanup(d1.con.close)

    def test_every_id_becomes_the_uuid5_of_its_old_value(self) -> None:
        with mock.patch.object(reid_d1, 'READ_ROWS', 3), mock.patch.object(reid_d1, 'MAX_STATEMENT_BYTES', 600):
            self.assertEqual(reid_d1.reid(self.d1, False, log=lambda _: None), 12)
        d1, expenditure, project = self.d1, uuid_of(self.expenditure), uuid_of(self.project)
        self.assertEqual(d1.one('select expenditure_id from expenditure'), (expenditure,))
        self.assertEqual(d1.one('select link_id, expenditure_id from expenditure_origin_link'),
                         (reid_d1.content_id(json.dumps([expenditure, self.origin], separators=(',', ':'))), expenditure))
        self.assertEqual(d1.one('select subject_id, node_key from expenditure_subject'), (uuid_of(self.subject), uuid_of(self.node)))
        self.assertEqual(d1.con.execute('select detail_id, parent_detail_id, subject_id from expenditure_detail order by name').fetchall(),
                         [(uuid_of(d), uuid_of(self.details[0]) if i else None, uuid_of(self.subject))
                          for i, d in enumerate(self.details)])
        self.assertEqual(d1.one('select project_year_id, project_id, initial_expenditure_detail_id from project_year'),
                         (reid_d1.content_id(json.dumps(['project_year', project, '2024'], separators=(',', ':'))), project,
                          uuid_of(self.details[0])))
        self.assertIsNone(d1.one('select value from sync_state'))
        self.assertEqual(reid_d1.reid(self.d1, False, log=lambda _: None), 0)

    def test_refuses_to_write_while_serving(self) -> None:
        self.d1.con.execute("update control set value = 'on' where key = 'serving'")
        with self.assertRaises(SystemExit):
            reid_d1.reid(self.d1, False, log=lambda _: None)
        self.assertEqual(self.d1.one('select expenditure_id from expenditure'), (self.expenditure,))

    def test_dry_run_writes_nothing(self) -> None:
        self.assertEqual(reid_d1.reid(self.d1, True, log=lambda _: None), 12)
        self.assertEqual(self.d1.one('select expenditure_id from expenditure'), (self.expenditure,))
        self.assertEqual(self.d1.one('select value from sync_state'), ('token',))


if __name__ == '__main__':
    unittest.main()
