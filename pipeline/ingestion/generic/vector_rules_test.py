import unittest

from ingestion.generic.patterns.quirks.vector_rules import framed, undoubled, with_lost_rows
from ingestion.lib.pdf_rules import PageRules, Rule


class LostRows(unittest.TestCase):
    def test_a_row_rule_the_usual_render_dropped_is_added_once(self):
        usual = PageRules(1, 842, 595, (), (Rule(154, 521, 661), Rule(209, 514, 661)))
        finer = PageRules(1, 842, 595, (Rule(521, 100, 176),), (Rule(154.4, 521, 661), Rule(176, 514, 661), Rule(209, 514, 661)))
        found = with_lost_rows(usual, finer)
        self.assertEqual(found.horizontal, (Rule(154, 521, 661), Rule(176, 514, 661), Rule(209, 514, 661)))
        self.assertEqual(found.vertical, ())

    def test_a_long_row_rule_reaches_the_frame_it_almost_touches(self):
        columns = (Rule(38, 32, 518), Rule(103, 32, 518), Rule(800, 32, 518))
        found = framed(PageRules(136, 842, 595, columns, (Rule(66.8, 45, 800), Rule(89, 516, 662))))
        self.assertEqual(found.horizontal, (Rule(66.8, 38, 800), Rule(89, 516, 662)))

    def test_a_column_rule_is_as_long_as_the_finer_reading_shows(self):
        found = with_lost_rows(PageRules(295, 842, 595, (Rule(103.5, 194, 562),), ()),
                               PageRules(295, 842, 595, (Rule(103.4, 133, 562), Rule(522, 264, 484)), ()))
        self.assertEqual(found.vertical, (Rule(103.5, 133, 562),))

    def test_a_column_rule_read_twice_is_kept_once(self):
        self.assertEqual(undoubled((Rule(221.2, 32, 342), Rule(221.5, 32, 342), Rule(38.2, 471, 540), Rule(39.5, 66, 541))),
                         (Rule(39.5, 66, 541), Rule(221.2, 32, 342)))


if __name__ == '__main__':
    unittest.main()
