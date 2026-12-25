import unittest

from ingestion.generic.patterns.readings.turned_summary import AMOUNT, group_rows
from shared.amount import number


class SplitSignTest(unittest.TestCase):
    def test_a_split_black_triangle_is_accepted_as_an_amount(self):
        self.assertIsNotNone(AMOUNT.fullmatch('▲1,234'))
        self.assertEqual(number('▲1,234'), -1234)

    def test_a_split_white_triangle_is_still_accepted(self):
        self.assertIsNotNone(AMOUNT.fullmatch('△1,234'))
        self.assertEqual(number('△1,234'), -1234)

    def test_an_amount_without_a_sign_is_still_accepted(self):
        self.assertIsNotNone(AMOUNT.fullmatch('1,234'))
        self.assertEqual(number('1,234'), 1234)


class GroupRowsTest(unittest.TestCase):
    def test_a_name_printed_over_two_lines_stays_one_row_with_a_wider_gap(self):
        first_line = {'text': '後期高齢者医療', 'up': (171.69, 294.40, 261.47, 300.78)}
        amounts = {'text': '840,602,000', 'up': (291.93, 298.05, 335.22, 305.91)}
        second_line = {'text': '広域連合納付金', 'up': (171.69, 302.32, 261.47, 308.70)}
        following = {'text': '諸支出金', 'up': (171.69, 313.29, 261.47, 321.15)}
        body = [second_line, following, amounts, first_line]
        self.assertEqual(len(group_rows(body, 3.0)), 4)
        rows = group_rows(body, 9.0)
        self.assertEqual(len(rows), 2)
        self.assertEqual([w['text'] for w in rows[0]], ['後期高齢者医療', '840,602,000', '広域連合納付金'])
        self.assertEqual([w['text'] for w in rows[1]], ['諸支出金'])


if __name__ == '__main__':
    unittest.main()
