import unittest

from ingestion.generic.layout import Band, Glyph
from ingestion.generic.tree import Group, entries_of


def glyph(text: str, x0: float, y0: float, height: float = 11.0) -> Glyph:
    return Glyph(text, x0, y0, x0 + height * len(text), y0 + height, 1, 0.0)


class DetachedNumberCodeTest(unittest.TestCase):
    def entries(self, words: list[Glyph]) -> list[tuple]:
        band = Band(50.0, 600.0, 1, ('説明',), [90.0, 130.0], 90.0, 130.0, words=words, kind='label')
        return entries_of(Group([band], '説明', False))

    def test_a_three_digit_code_set_apart_from_its_name_is_a_code(self):
        words = [glyph('１００', 262.0, 100.0), glyph('全国市議会議長会負担金', 306.0, 100.0),
                 glyph('367', 530.0, 100.0)]
        self.assertEqual([(code, name) for _, _, code, name in self.entries(words)],
                         [('100', '全国市議会議長会負担金')])

    def test_a_name_starting_with_three_full_width_digits_keeps_them(self):
        words = [glyph('１００周年記念事業費', 262.0, 100.0), glyph('500', 530.0, 100.0)]
        self.assertEqual([(code, name) for _, _, code, name in self.entries(words)],
                         [(None, '100周年記念事業費')])


if __name__ == '__main__':
    unittest.main()
