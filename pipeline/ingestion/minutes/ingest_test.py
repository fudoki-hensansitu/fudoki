import contextlib
import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from ingestion.minutes import ingest, members
from ingestion.minutes.common import Meeting, Speech, meeting_id, member_id
from ingestion.minutes.speakers import Speakers
from serving import minutes_d1

MIGRATIONS = Path(minutes_d1.__file__).resolve().parents[2] / minutes_d1.MIGRATIONS
CODE = '131105'


class SqliteD1:
    def __init__(self) -> None:
        self.con = sqlite3.connect(':memory:', isolation_level=None)
        for path in sorted(MIGRATIONS.glob('*.sql')):
            self.con.executescript(path.read_text(encoding='utf-8'))
        self.calls = 0
        self.fail_after: int | None = None

    def batch(self, statements: list[dict]) -> list[dict]:
        self.calls += 1
        out = []
        for s in statements:
            if self.fail_after is not None and not s['sql'].startswith('select'):
                if self.fail_after == 0:
                    raise RuntimeError('cf が切れた')
                self.fail_after -= 1
            out.append({'success': True, 'results': {'rows': self.con.execute(s['sql']).fetchall()}})
        return out


class Source:
    code = CODE

    def __init__(self, pages: dict[str, list[str | None]], misprints: dict[str, str]) -> None:
        self.pages = pages
        self.speakers = Speakers((), (), misprints=misprints)

    held_on = '2026-12-01'

    def url(self, local_id: str) -> str:
        return f'https://example.jp/{local_id}'

    def list_ids(self, from_reiwa: int) -> list[str]:
        return sorted(self.pages)

    def download(self, local_id: str) -> str:
        return json.dumps(self.pages[local_id])

    def roster(self, page: str) -> set[str]:
        return set()

    def parse(self, local_id: str, page: str, known: set[str]) -> tuple[Meeting, list[Speech]]:
        meeting = Meeting(meeting_id(CODE, local_id), CODE, '題', 'plenary', '本会議', self.held_on, self.url(local_id), '', 'h')
        return meeting, [Speech(meeting.meeting_id, i, '委員', 'member', name, '本文') for i, name in enumerate(json.loads(page), 1)]


class MembersCompleteTest(unittest.TestCase):
    def setUp(self) -> None:
        self.d1 = SqliteD1()
        self.addCleanup(self.d1.con.close)
        self.misprints: dict[str, str] = {}
        cache = tempfile.TemporaryDirectory()
        self.addCleanup(cache.cleanup)
        for patch in (mock.patch.object(ingest, 'CACHE', Path(cache.name)), mock.patch.object(minutes_d1, 'BATCH_INTERVAL_SECONDS', 0)):
            patch.start()
            self.addCleanup(patch.stop)

    def store(self, local_id: str, *names: str | None) -> None:
        for i, name in enumerate(names, 1):
            self.d1.con.execute("insert into assembly_speech (meeting_id, seq, speaker_label, speaker_kind, member_name, body) values (?, ?, '委員', 'member', ?, '')",
                                (meeting_id(CODE, local_id), i, name))
        self.d1.con.execute("insert into assembly_meeting values (?, ?, '', 'plenary', '', '2026-12-01', ?, '', 'old')",
                            (meeting_id(CODE, local_id), CODE, f'https://example.jp/{local_id}'))

    def run_main(self, module, pages: dict[str, list[str | None]], *args: str) -> tuple[int, str]:
        source = Source(pages, self.misprints)
        out = io.StringIO()
        with (mock.patch.object(module, 'D1', lambda *_: self.d1), mock.patch.object(module, 'reader', lambda _: source),
              mock.patch('sys.argv', ['x', '--local', '--jurisdiction', CODE, *args]),
              contextlib.redirect_stdout(out), contextlib.redirect_stderr(out)):
            return module.main(), out.getvalue()

    def names(self, table: str, column: str) -> list[str]:
        return [r[0] for r in self.d1.con.execute(f'select distinct "{column}" from {table} where "{column}" is not null order by 1')]

    def test_new_speeches_bring_their_members(self):
        code, _ = self.run_main(ingest, {'a': ['青木英太', None, '青木英太']}, '--add-members')
        self.assertEqual(code, 0)
        self.assertEqual(self.d1.con.execute('select * from assembly_member').fetchall(), [(CODE, '青木英太', member_id(CODE, '青木英太'))])

    def test_stops_until_stored_speeches_have_their_members(self):
        self.store('a', 'はまよう子', None)
        pages = {'a': ['はまよう子', None], 'b': ['青木英太']}
        code, out = self.run_main(ingest, pages)
        self.assertEqual(code, 1)
        self.assertIn('はまよう子', out)
        self.assertIn('minutes:members', out)
        self.assertEqual(self.names('assembly_speech', 'meeting_id'), [meeting_id(CODE, 'a')])
        self.assertEqual(self.names('assembly_member', 'name'), [])
        self.assertEqual(self.run_main(members, pages)[0], 0)
        self.assertEqual(self.names('assembly_member', 'name'), ['はまよう子'])
        self.assertEqual(self.run_main(ingest, pages, '--add-members')[0], 0)
        self.assertEqual(self.names('assembly_member', 'name'), ['はまよう子', '青木英太'])

    def test_member_without_id_is_not_listed(self):
        self.store('a', 'はまよう子')
        self.d1.con.execute("insert into assembly_member (jurisdiction_code, name) values (?, 'はまよう子')", (CODE,))
        pages = {'a': ['はまよう子'], 'b': ['青木英太']}
        self.assertEqual(self.run_main(ingest, pages)[0], 1)
        self.assertEqual(self.run_main(members, pages)[0], 0)
        self.assertEqual(self.d1.con.execute('select * from assembly_member').fetchall(), [(CODE, 'はまよう子', member_id(CODE, 'はまよう子'))])

    def test_reparse_replaces_wrong_names_and_fills_members(self):
        self.store('a', 'くろだあいこ石川ナオミ', 'くろだあいこ')
        code, _ = self.run_main(ingest, {'a': ['くろだあいこ', 'くろだあいこ']}, '--reparse', '--add-members')
        self.assertEqual(code, 0)
        self.assertEqual(self.names('assembly_speech', 'member_name'), ['くろだあいこ'])
        self.assertEqual(self.names('assembly_member', 'name'), ['くろだあいこ'])

    def test_unknown_member_stops_the_write(self):
        self.store('b', None)
        for pages, args in (({'a': ['青木英太はまよう子'], 'b': [None]}, ()), ({'b': ['青木英太はまよう子']}, ('--reparse',))):
            with self.subTest(args):
                code, out = self.run_main(ingest, pages, *args)
                self.assertEqual(code, 1)
                self.assertIn('青木英太はまよう子', out)
                self.assertEqual(self.names('assembly_speech', 'member_name'), [])
                self.assertEqual(self.names('assembly_member', 'name'), [])

    def stored_text(self) -> list[tuple[str, str]]:
        return self.d1.con.execute('select speaker_label, body from assembly_speech').fetchall()

    def test_reparse_rewrites_the_printed_label_and_body_of_the_same_page(self):
        self.store('a', None)
        self.d1.con.execute("update assembly_speech set speaker_label = '青木英太', body = '委員　　本文'")
        self.assertEqual(self.run_main(ingest, {'a': [None]}, '--reparse')[0], 0)
        self.assertEqual(self.stored_text(), [('青木英太', '委員　　本文')])
        self.d1.con.execute("update assembly_meeting set content_hash = 'h'")
        self.assertEqual(self.run_main(ingest, {'a': [None]}, '--reparse')[0], 0)
        self.assertEqual(self.stored_text(), [('委員', '本文')])
        self.d1.con.execute("update assembly_speech set body = '文本'")
        self.assertEqual(self.run_main(ingest, {'a': [None]}, '--reparse')[0], 0)
        self.assertEqual(self.stored_text(), [('委員', '本文')])

    def test_downloaded_page_equals_its_copy(self):
        source = Source({}, {})
        with mock.patch.object(source, 'download', lambda _: '印字\r\n本文'):
            self.assertEqual(ingest.fetch(source, 'a', True), ingest.fetch(source, 'a', False))

    def test_misprint_is_not_a_member(self):
        self.misprints = {'松嶋裕一郎': '松嶋祐一郎'}
        self.store('a', '松嶋裕一郎')
        self.assertEqual(self.run_main(members, {})[0], 0)
        self.assertEqual(self.run_main(ingest, {'a': [], 'b': ['松嶋裕一郎']})[0], 0)
        self.assertEqual(self.names('assembly_speech', 'member_name'), ['松嶋祐一郎'])
        self.assertEqual(self.names('assembly_member', 'name'), ['松嶋祐一郎'])

    def test_interrupted_write_leaves_no_speech_without_member(self):
        for n in range(6):
            with self.subTest(n):
                self.d1.con.executescript('delete from assembly_speech; delete from assembly_meeting; delete from assembly_member')
                self.d1.fail_after = n
                with self.assertRaises(RuntimeError):
                    self.run_main(ingest, {'a': ['青木英太', 'はまよう子']}, '--add-members')
                self.d1.fail_after = None
                self.assertEqual(self.d1.con.execute('select * from assembly_speech where member_name not in (select name from assembly_member)').fetchall(), [])

    def stored_urls(self) -> dict[str, str]:
        return dict(self.d1.con.execute('select meeting_id, source_url from assembly_meeting'))

    def test_moved_url_updates_the_stored_meeting(self):
        self.store('a', None)
        self.d1.con.execute("update assembly_meeting set source_url = 'https://example.jp/old'")
        self.assertEqual(self.run_main(ingest, {'a': [None]})[0], 0)
        self.assertEqual(self.stored_urls(), {meeting_id(CODE, 'a'): 'https://example.jp/a'})

    def test_refetch_that_returns_another_day_writes_nothing(self):
        self.store('a', None)
        with mock.patch.object(Source, 'held_on', '2026-12-02'):
            code, out = self.run_main(ingest, {'a': ['青木英太']}, '--refetch', 'a')
        self.assertEqual(code, 1)
        self.assertIn('開催日', out)
        self.assertEqual(self.names('assembly_speech', 'member_name'), [])


if __name__ == '__main__':
    unittest.main()
