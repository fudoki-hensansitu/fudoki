import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ingestion.generic import repair
from ingestion.generic.patterns import building
from ingestion.generic.patterns.quirks.traced_glyphs import LOST, Restorer, ordered


class RestoredGlyphs(unittest.TestCase):
    def test_order_covers_kana_and_kanji(self):
        self.assertEqual([ordered(glyph) for glyph in (2101, 2195, 2893)], ['ぁ', 'ァ', '一'])
        self.assertIsNone(ordered(15435))

    def test_restores_only_a_font_whose_known_glyphs_follow_the_order(self):
        restore = Restorer({'15435': '齢'})
        self.assertEqual(restore('ABCDEF+Font', 2893, LOST), '一')
        self.assertEqual(restore('ABCDEF+Font', 15435, LOST), '齢')
        with self.assertRaises(ValueError):
            restore.check()
        restore('GHIJKL+Font', 2894, ordered(2894))
        restore.check()
        restore('GHIJKL+Font', 2895, '一')
        with self.assertRaises(ValueError):
            restore.check()

    def test_undeclared_glyph_stops(self):
        with self.assertRaises(ValueError):
            Restorer()('ABCDEF+Font', 15435, LOST)

    def test_failed_restoration_stops_the_conversion(self):
        failure = ValueError('glyph')
        with tempfile.NamedTemporaryFile(suffix='.pdf') as pdf, patch.object(repair, 'display_size', return_value={}), \
                patch.object(repair, 'crop_to_box'), patch.object(repair, 'drop_invisible', side_effect=failure):
            with building({'quirks': {'traced_glyphs': {'glyph_order': 'ms_gothic', 'reason': 'x'}}}):
                with self.assertRaises(ValueError):
                    repair.repair(Path(pdf.name), [])
            with building({'quirks': {'traced_glyphs': True}}):
                _, report = repair.repair(Path(pdf.name), [])
                self.assertEqual(report.invisible_error, 'ValueError: glyph')


if __name__ == '__main__':
    unittest.main()
