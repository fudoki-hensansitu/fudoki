import unittest

from ingestion.generic.layout import Glyph, kind_heading
from ingestion.generic.tree import amount_kind_heading, amount_kind_label


def glyphs(texts: list[str]) -> list[Glyph]:
    return [Glyph(text, i * 10.0, 0.0, (i + 1) * 10.0, 10.0, 1, i) for i, text in enumerate(texts)]


class ParenKindHeadingTest(unittest.TestCase):
    def test_a_paren_wrapped_known_heading_matches_as_is(self):
        self.assertEqual(kind_heading('(未還付額)'), '(未還付額)')
        self.assertEqual([g.text for g in amount_kind_heading(glyphs(['(未還付額)', '1,000']))],
                         ['(未還付額)'])

    def test_a_wrap_fragment_with_a_lone_paren_is_not_a_heading(self):
        self.assertIsNone(kind_heading('計)'))
        self.assertIsNone(kind_heading('(計'))
        self.assertEqual(amount_kind_heading(glyphs(['計)', '1,000'])), [])
        self.assertEqual(amount_kind_heading(glyphs(['(計', '1,000'])), [])

    def test_a_paired_paren_heading_still_matches_without_parens(self):
        self.assertEqual(kind_heading('(当初予算額)'), '当初予算額')
        self.assertEqual([g.text for g in amount_kind_heading(glyphs(['(当初予算額)', '1,000']))],
                         ['(当初予算額)'])
        self.assertEqual(kind_heading('(計)'), '計')

    def test_a_stacked_label_keeps_a_known_paren_wrapped_heading(self):
        self.assertEqual(amount_kind_label('(未還付額)'), '(未還付額)')
        self.assertEqual(amount_kind_label('(当初予算額)'), '当初予算額')
        self.assertEqual(amount_kind_label('計)'), '計)')


if __name__ == '__main__':
    unittest.main()
