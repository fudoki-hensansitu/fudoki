import unittest

from ingestion.generic.patterns.readings.turned_summary import AMOUNT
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


if __name__ == '__main__':
    unittest.main()
