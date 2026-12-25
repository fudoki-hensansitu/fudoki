import unittest

from ingestion.generic.layout import Band, Glyph
from ingestion.generic.patterns import building
from ingestion.generic.tree import Group, subject_items


def glyph(text: str, x0: float, y0: float, height: float = 8.0) -> Glyph:
    return Glyph(text, x0, y0, x0 + height * len(text), y0 + height, 1, 0.0)


def group() -> Group:
    rows = [90.0, 110.0, 130.0, 150.0, 170.0, 190.0]
    bands = [
        Band(45.0, 60.0, 1, ('款',), rows, 90.0, 190.0, words=[], kind='label'),
        Band(60.0, 75.0, 1, ('項',), rows, 90.0, 190.0, words=[], kind='label'),
        Band(75.0, 110.0, 1, ('目',), rows, 90.0, 190.0, words=[
            glyph('1', 76.0, 100.0), glyph('医療給付費', 84.0, 100.0),
        ], kind='label'),
        Band(110.0, 200.0, 1, ('目',), rows, 90.0, 190.0, words=[
            glyph('1', 112.0, 120.0), glyph('退職被保険者等医療給付費分', 120.0, 120.0),
            glyph('（1）', 112.0, 140.0), glyph('退職被保険者等医療給付費分', 126.0, 140.0),
            glyph(')', 112.0, 160.0), glyph('退職被保険者等医療給付費分', 120.0, 160.0),
        ], kind='label'),
    ]
    return Group(bands, '歳出', True, mode='bands')


class FourthLevelBandsTest(unittest.TestCase):
    def test_numbered_parenthesised_and_bracket_dropped_rows_stay_on_the_fourth_band(self):
        with building({'hierarchy': {'subject': {'fourth_level_axis': '事業'}}}):
            items = subject_items(group())
        self.assertEqual([(item.level, item.name) for item in items], [
            (2, '医療給付費'),
            (3, '退職被保険者等医療給付費分'),
            (3, '退職被保険者等医療給付費分'),
            (3, ')退職被保険者等医療給付費分'),
        ])

    def test_a_codeless_row_snaps_to_the_first_band_with_the_same_name_without_a_fourth_level(self):
        items = subject_items(group())
        self.assertEqual([(item.level, item.name) for item in items], [
            (2, '医療給付費'),
            (3, '退職被保険者等医療給付費分'),
            (3, '退職被保険者等医療給付費分'),
            (2, ')退職被保険者等医療給付費分'),
        ])


if __name__ == '__main__':
    unittest.main()
