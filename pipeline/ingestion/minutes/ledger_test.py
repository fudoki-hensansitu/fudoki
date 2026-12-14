import json
import tempfile
import unittest
from pathlib import Path

from ingestion.minutes import ledger
from ingestion.minutes.readers import CODES


class LedgerTest(unittest.TestCase):
    def test_selected_councils_have_readers(self):
        selected = sorted(p.stem for p in ledger.SELECTIONS.glob('*.json')
                          if json.loads(p.read_text(encoding='utf-8')).get('minutes_selection', {}).get('status') == 'selected')
        self.assertEqual(selected, CODES)
        for code in CODES:
            self.assertTrue(ledger.path(code).exists(), code)

    def test_since_refuses_unselected(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, '131041.json').write_text(json.dumps({'minutes_selection': {'status': 'excluded'}}), encoding='utf-8')
            Path(directory, '131024.json').write_text(json.dumps({'minutes_selection': {'status': 'selected', 'since': 2024}}), encoding='utf-8')
            self.assertEqual(ledger.since('131024', Path(directory)), 2024)
            for code in ('131041', '999999'):
                with self.assertRaises(ValueError):
                    ledger.since(code, Path(directory))

    def test_row_url_drops_session_code(self):
        self.assertEqual(ledger.row_url('https://www.kensakusystem.jp/meguro/cgi-bin3/ResultFrame.exe?Code=hxcv8&fileName=R060110B03&startPos=0'),
                         'https://www.kensakusystem.jp/meguro/cgi-bin3/ResultFrame.exe?fileName=R060110B03&startPos=0')
        voices = 'https://suginami.gijiroku.com/voices/voices/cgi/voiweb.exe?ACT=200&KENSAKU=0&SORT=0&KTYP=0,1,2,3&FINO=2758'
        self.assertEqual(ledger.row_url(voices), voices)

    def test_write_sorts_and_compares(self):
        with tempfile.TemporaryDirectory() as directory:
            rows = {i: ledger.Row(i, f'https://example.jp/{i}', s) for i, s in (('b', '1' * 16), ('a', '2' * 16))}
            ledger.write('131024', rows, Path(directory))
            lines = ledger.path('131024', Path(directory)).read_text(encoding='utf-8').splitlines()
            self.assertEqual([json.loads(line)['local_id'] for line in lines], ['a', 'b'])
            self.assertEqual(ledger.read('131024', Path(directory)), rows)
            self.assertEqual(ledger.compare(rows, {'a': '2' * 16, 'b': '3' * 16, 'c': '4' * 16}), (['c'], [], ['b']))


if __name__ == '__main__':
    unittest.main()
