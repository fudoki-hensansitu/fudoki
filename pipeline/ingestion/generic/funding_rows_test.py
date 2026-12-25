import unittest

from ingestion.generic.layout import Band, Glyph, Logical
from ingestion.generic.tree import build


def glyph(text: str, x0: float, y0: float, height: float = 9.0) -> Glyph:
    return Glyph(text, x0, y0, x0 + height * len(text) * 0.5, y0 + height, 1, 0.0)


def logical() -> Logical:
    rows = [92.5, 107.5, 122.5, 137.5, 152.5, 167.5, 182.5, 197.5, 212.5]
    bands = [
        Band(37.5, 54.8, 1, ('目',), rows, 90.0, 220.0, words=[
            glyph('4', 39.0, 100.0),
        ], kind='label'),
        Band(54.8, 123.2, 1, ('目',), rows, 90.0, 220.0, words=[
            glyph('県知事選挙費', 56.0, 100.0),
            glyph('（特定財源の内訳）', 56.0, 115.0),
            glyph('県知事選挙費県委託金', 56.0, 130.0),
            glyph('参議院議員', 56.0, 145.0),
            glyph('通常選挙費', 56.0, 160.0),
            glyph('市長選挙費', 56.0, 175.0),
            glyph('市議会議員', 56.0, 190.0),
            glyph('補欠選挙費', 56.0, 205.0),
        ], kind='label'),
        Band(123.2, 181.9, 1, ('本年度',), rows, 90.0, 220.0, words=[
            glyph('28,343', 140.0, 100.0),
            glyph('-', 170.0, 145.0),
            glyph('-', 170.0, 175.0),
            glyph('-', 170.0, 190.0),
        ], kind='amount'),
        Band(181.9, 244.0, 1, ('前年度',), rows, 90.0, 220.0, words=[
            glyph('0', 230.0, 100.0),
            glyph('30,395', 205.0, 145.0),
            glyph('28,375', 205.0, 175.0),
            glyph('9,920', 210.0, 190.0),
        ], kind='amount'),
        Band(244.0, 306.2, 1, ('比較',), rows, 90.0, 220.0, words=[
            glyph('28,343', 260.0, 100.0),
            glyph('△30,395', 255.0, 145.0),
            glyph('△28,375', 255.0, 175.0),
            glyph('△9,920', 260.0, 190.0),
        ], kind='amount'),
        Band(306.2, 368.3, 1, ('本年度予算額の財源内訳', '特定財源', '国県支出金'), rows, 90.0, 220.0, words=[
            glyph('28,343', 320.0, 100.0),
            glyph('28,343', 320.0, 130.0),
        ], kind=None),
        Band(368.3, 430.4, 1, ('本年度予算額の財源内訳', '一般財源'), rows, 90.0, 220.0, words=[
        ], kind=None),
    ]
    return Logical([1], bands, None, [], level_titles=[
        ('款', '2', '総務費', [glyph('総務費', 56.0, 50.0)], None),
        ('項', '4', '選挙費', [glyph('選挙費', 56.0, 65.0)], None),
    ])


class FundingRowsTest(unittest.TestCase):
    def test_a_wrapped_abolished_moku_after_the_funding_breakdown_keeps_its_full_name(self):
        names = [node['name_text'] for node in build([logical()]).nodes]
        self.assertIn('参議院議員通常選挙費', names)
        self.assertIn('市長選挙費', names)
        self.assertIn('市議会議員補欠選挙費', names)
        self.assertNotIn('参議院議員', names)
        self.assertNotIn('市議会議員', names)
        self.assertNotIn('通常選挙費', names)
        self.assertNotIn('補欠選挙費', names)
        self.assertNotIn('県知事選挙費県委託金', names)
        self.assertNotIn('（特定財源の内訳）', names)


if __name__ == '__main__':
    unittest.main()
