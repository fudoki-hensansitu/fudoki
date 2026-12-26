import unittest

from ingestion.generic.layout import Glyph
from ingestion.generic.tree import _leading_amount


def glyph(text: str) -> Glyph:
    return Glyph(text, 330.0, 700.0, 330.0 + 10.0 * len(text), 710.0, 347, 0)


class LeadingAmountTest(unittest.TestCase):
    def test_a_grouped_amount_followed_by_a_dot_keeps_only_the_amount(self):
        self.assertEqual(_leading_amount(glyph('1,036,313・')).text, '1,036,313')

    def test_a_bare_amount_followed_by_a_dot_and_a_note_keeps_only_the_amount(self):
        self.assertEqual(_leading_amount(glyph('2・布設替等の受託工事に要する費用')).text, '2')
        self.assertEqual(_leading_amount(glyph('1・固定資産の売却損')).text, '1')

    def test_a_bare_amount_followed_only_by_a_dot_keeps_only_the_amount(self):
        self.assertEqual(_leading_amount(glyph('1・')).text, '1')

    def test_a_bare_amount_followed_by_a_dot_and_a_digit_is_not_cut(self):
        self.assertEqual(_leading_amount(glyph('2・5')).text, '2・5')

    def test_a_word_without_a_leading_amount_is_unchanged(self):
        self.assertEqual(_leading_amount(glyph('布設替等の受託工事に要する費用')).text, '布設替等の受託工事に要する費用')


if __name__ == '__main__':
    unittest.main()
