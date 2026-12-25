import unittest

from ingestion.generic.patterns.quirks.vector_rules import with_lost_rows
from ingestion.lib.pdf_rules import PageRules, Rule


class LostRows(unittest.TestCase):
    def test_a_row_rule_the_usual_render_dropped_is_added_once(self):
        usual = PageRules(1, 842, 595, (), (Rule(154, 521, 661), Rule(209, 514, 661)))
        finer = PageRules(1, 842, 595, (Rule(521, 100, 176),), (Rule(154.4, 521, 661), Rule(176, 514, 661), Rule(209, 514, 661)))
        found = with_lost_rows(usual, finer)
        self.assertEqual(found.horizontal, (Rule(154, 521, 661), Rule(176, 514, 661), Rule(209, 514, 661)))
        self.assertEqual(found.vertical, ())


if __name__ == '__main__':
    unittest.main()
