import unittest

from ingestion.generic.patterns.quirks.page_edge_rules import dropped
from ingestion.lib.pdf_rules import PageRules, Rule


class StackedTables(unittest.TestCase):
    def test_only_the_rules_of_the_declared_band_are_read(self):
        found = PageRules(9, 842, 595, (Rule(36, 132, 199), Rule(130, 132, 199), Rule(36, 330, 550), Rule(102, 100, 550)),
                          (Rule(132, 36, 798), Rule(330, 36, 798)))
        kept = dropped(found, {'tables': [{'page': 9, 'y_range': [265, 595]}]})
        self.assertEqual(kept.vertical, (Rule(36, 330, 550), Rule(102, 265, 550)))
        self.assertEqual(kept.horizontal, (Rule(330, 36, 798),))
        self.assertEqual(dropped(found, {'tables': [{'page': 8, 'y_range': [265, 595]}]}), found)


if __name__ == '__main__':
    unittest.main()
