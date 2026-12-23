import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from ingestion.minutes import ledger, reid
from ingestion.minutes.common import meeting_id
from ingestion.minutes.ingest_test import SqliteD1
from ingestion.minutes.voices_test import LOCAL_ID, page

VOICES = '131156'
KENSAKU = '131105'
STORED_TITLE = '令和 ７年１２月１２日保健福祉委員会 12月12日-01号'


class ReidTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.d1 = SqliteD1()
        self.addCleanup(self.d1.con.close)
        for patch in (mock.patch.object(reid, 'CACHE', self.root / 'cache'), mock.patch.object(reid, 'D1', lambda *_: self.d1),
                      mock.patch.object(reid, 'CODES', [KENSAKU, VOICES]),
                      mock.patch.object(ledger.read, '__defaults__', (self.root,)), mock.patch.object(ledger.write, '__defaults__', (self.root,))):
            patch.start()
            self.addCleanup(patch.stop)
        for code, local_id, title in ((VOICES, '3054', STORED_TITLE), (KENSAKU, 'R060527_2B07', '題')):
            self.store(code, local_id, title)
            ledger.write(code, {local_id: ledger.Row(local_id, f'https://example.jp/{local_id}', 'a' * 16)})

    def store(self, code: str, local_id: str, title: str) -> None:
        old = f'{code}:{local_id}'
        self.d1.con.execute("insert into assembly_meeting values (?, ?, ?, 'plenary', '', '2025-12-12', '', '', '')", (old, code, title))
        self.d1.con.executemany("insert into assembly_speech (meeting_id, seq, speaker_label, speaker_kind, body) values (?, ?, '', 'other', '')",
                                [(old, 1), (old, 2)])

    def run_main(self, *args: str) -> str:
        out = io.StringIO()
        with mock.patch('sys.argv', ['x', '--database-id', 'x', *args]), contextlib.redirect_stdout(out):
            self.assertEqual(reid.main(), 0)
        return out.getvalue()

    def ids(self, table: str) -> dict[str, int]:
        return dict(self.d1.con.execute(f'select meeting_id, count(*) from {table} group by 1'))

    def test_rewrites_meetings_speeches_ledger_and_cache(self):
        raw = self.root / 'cache' / VOICES / 'raw'
        raw.mkdir(parents=True)
        (raw / '3054.html').write_text(page('○委員長'), encoding='utf-8')
        before = self.ids('assembly_speech')
        self.assertIn('書き換える会議 2 / 2、発言 4', self.run_main('--dry-run'))
        self.assertEqual(self.ids('assembly_speech'), before)
        self.d1.fail_after = 3
        with self.assertRaises(RuntimeError):
            self.run_main()
        self.d1.fail_after = None
        self.run_main()
        new = {meeting_id(VOICES, LOCAL_ID): 2, meeting_id(KENSAKU, 'R060527_2B07'): 2}
        self.assertEqual(self.ids('assembly_speech'), new)
        self.assertEqual(set(self.ids('assembly_meeting')), set(new))
        self.assertEqual(ledger.read(VOICES), {LOCAL_ID: ledger.Row(LOCAL_ID, 'https://example.jp/3054', 'a' * 16)})
        self.assertEqual([f.name for f in raw.iterdir()], [f'{LOCAL_ID}.html'])
        self.assertIn('書き換える会議 0 / 2、発言 0', self.run_main())

    def test_two_meetings_with_one_id_write_nothing(self):
        self.store(VOICES, '3055', STORED_TITLE)
        before = self.ids('assembly_meeting')
        for recorded in (['3054', '3055'], ['3054']):
            with self.subTest(recorded):
                ledger.write(VOICES, {i: ledger.Row(i, 'https://example.jp', 'a' * 16) for i in recorded})
                with self.assertRaises(SystemExit):
                    self.run_main()
                self.assertEqual(self.ids('assembly_meeting'), before)


if __name__ == '__main__':
    unittest.main()
