import unittest

from ingestion.generic.layout import Band, Glyph
from ingestion.generic.tree import Group, items


def glyph(text: str, x0: float, y0: float, height: float = 8.0) -> Glyph:
    return Glyph(text, x0, y0, x0 + height * len(text), y0 + height, 1, 0.0)


def group(words: list[Glyph]) -> Group:
    band = Band(50.0, 300.0, 1, ('説明',), [90.0, 130.0], 90.0, 130.0, words=words, kind='label')
    return Group([band], '説明', False)


class AmountKindNoteTest(unittest.TestCase):
    def test_a_note_line_that_reads_as_an_amount_kind_stays_its_own_item(self):
        words = [glyph('市民税', 60.0, 100.0), glyph('86', 285.0, 100.0, 4.0),
                 glyph('収入済額中未還付分', 60.0, 112.0), glyph('1609', 285.0, 112.0, 4.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')],
                         ['市民税', '収入済額中未還付分'])

    def test_a_plain_amount_kind_line_folds_into_the_previous_row(self):
        words = [glyph('市民税', 60.0, 100.0), glyph('86', 285.0, 100.0, 4.0),
                 glyph('補正予算額', 60.0, 112.0), glyph('10', 285.0, 112.0, 4.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')], ['市民税'])

    def test_an_amount_kind_that_is_also_an_annotation_word_folds_into_the_previous_row(self):
        words = [glyph('市民税', 60.0, 100.0), glyph('86', 285.0, 100.0, 4.0),
                 glyph('繰越明許費', 60.0, 112.0), glyph('10', 285.0, 112.0, 4.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')], ['市民税'])

    def test_a_transfer_note_line_ending_in_kara_keeps_its_kind_line(self):
        words = [glyph('委託料から', 60.0, 100.0),
                 glyph('流用', 60.0, 112.0), glyph('10', 285.0, 112.0, 4.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')], ['委託料から流用'])


if __name__ == '__main__':
    unittest.main()
