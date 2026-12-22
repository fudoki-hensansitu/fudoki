import unittest

from ingestion.generic.observe import Word
from ingestion.generic.patterns.quirks.departments_below import join


def word(text, x0, x1, y):
    return Word(text, x0, y, x1, y + 8)


def joined(*lines):
    return [w.text for w in join([list(line) for line in lines], lambda w: w.text.replace(',', '').isdigit())]


class DepartmentsBelowTest(unittest.TestCase):
    def test_department_starting_left_of_a_right_aligned_amount_joins_the_row(self):
        self.assertEqual(joined(
            [word('子育て短期支援', 110, 200, 0), word('30', 381, 389, 0)],
            [word('〔子ども家庭支援センター〕', 373, 480, 11)],
        ), ['子育て短期支援', '30', '〔子ども家庭支援センター〕'])

    def test_second_department_follows_the_first(self):
        self.assertEqual(joined(
            [word('管理運営', 110, 200, 0), word('1,234', 369, 389, 0), word('〔用地・施設活用担当〕', 395, 470, 0)],
            [word('〔清川二丁目プロジェクト推進課〕', 373, 490, 11)],
        ), ['管理運営', '1,234', '〔用地・施設活用担当・清川二丁目プロジェクト推進課〕'])

    def test_bracketed_line_left_of_the_amount_stays(self):
        self.assertEqual(joined(
            [word('観光振興', 110, 200, 0), word('1,234', 369, 389, 0)],
            [word('〔入湯税対象経費〕', 110, 190, 11)],
        ), ['観光振興', '1,234', '〔入湯税対象経費〕'])


if __name__ == '__main__':
    unittest.main()
