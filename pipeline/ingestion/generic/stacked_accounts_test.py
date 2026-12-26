import unittest

from ingestion.generic.observe import Page, Rule
from ingestion.generic.patterns import building
from ingestion.generic.patterns.layout.stacked_accounts import read
from ingestion.generic.pdf_words import Word

ROWS = [(150, '101'), (170, '102'), (190, '201'), (210, '202'), (230, '203')]


def word(text: str, x: float, y: float) -> Word:
    return Word(text, x, y, x + 8 * len(text), y + 8)


def ruled(number: int, columns: list[float], words: list[Word], blocks: list[float]) -> Page:
    rules = [Rule(x, 100, x, 250) for x in columns]
    rules += [Rule(columns[0], y, columns[-1], y) for y in (100, 140, *blocks, 250)]
    return Page(number, 595, 842, words, rules)


def spread() -> list[Page]:
    names = [word(c, 60, y) for c, y in (('介', 145), ('護', 158), ('保', 170))]
    names += [word(c, x, y) for c, x, y in (('光', 65, 195), ('陽', 65, 215), ('造', 55, 195), ('成', 55, 215))]
    left = [word('区分', 100, 115), word('予算現額', 210, 115), *names]
    left += [w for y, amount in ROWS for w in (word('款' + amount[-1], 100, y), word(amount, 220, y))]
    right = [word('支出済額', 210, 115), *(word('9' + amount, 220, y) for y, amount in ROWS)]
    return [ruled(8, [50, 80, 200, 300], left, [185]), ruled(9, [50, 200, 300], right, [185])]


def rows(label: str) -> tuple[list[str], list[str]]:
    with building({'quirks': {'stacked_account': label}}):
        logicals = read(spread(), columns={})
    found = {w.text for logical in logicals for band in logical.bands for w in band.words}
    return [a for _, a in ROWS if a in found], [a for _, a in ROWS if '9' + a in found]


class StackedAccountsTest(unittest.TestCase):
    def test_only_the_rows_beside_the_label_are_read_on_both_pages(self):
        self.assertEqual(rows('介護保'), (['101', '102'], ['101', '102']))

    def test_a_label_set_in_two_columns_is_read_from_either_side(self):
        for label in ('光陽造成', '造成光陽'):
            self.assertEqual(rows(label), (['201', '202', '203'], ['201', '202', '203']))

    def test_a_label_that_is_not_printed_stops_the_conversion(self):
        with self.assertRaises(ValueError):
            rows('国民健康保険')


if __name__ == '__main__':
    unittest.main()
