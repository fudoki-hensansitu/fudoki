import unittest

from ingestion.generic.headers import canonical


class CanonicalTest(unittest.TestCase):
    def test_an_axis_split_across_the_fold_is_completed_from_the_known_label(self):
        self.assertEqual(canonical('予算／小計', None, {'予算額／小計', '当初予算額'}), '予算額／小計')
        self.assertEqual(canonical('予算／地方公営企業法第26条の規定による繰越額', None,
                                   {'予算額／地方公営企業法第26条の規定による繰越額',
                                    '翌年度繰越額／地方公営企業法第26条の規定による繰越額'}),
                         '予算額／地方公営企業法第26条の規定による繰越額')

    def test_a_known_leaf_is_left_alone(self):
        self.assertEqual(canonical('予算／当初予算額', None, {'当初予算額', '予算額／小計'}),
                         '予算／当初予算額')

    def test_two_completions_are_not_guessed(self):
        self.assertEqual(canonical('予算／小計', None, {'予算額／小計', '予算現額／小計'}),
                         '予算／小計')


if __name__ == '__main__':
    unittest.main()
