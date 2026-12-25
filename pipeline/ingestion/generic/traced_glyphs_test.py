import unittest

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


if __name__ == '__main__':
    unittest.main()
