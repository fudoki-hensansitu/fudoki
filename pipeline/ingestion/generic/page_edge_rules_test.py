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

    def test_the_rule_that_sets_names_in_parts_no_columns(self):
        found = PageRules(9, 842, 595, (Rule(514, 66, 550), Rule(521, 100, 140), Rule(602, 66, 550)), ())
        self.assertEqual([r.position for r in dropped(found, {'indents': [518, 525]}).vertical], [514, 602])

    def test_a_first_table_that_goes_on_reaches_the_next_one(self):
        found = PageRules(279, 842, 595, (Rule(37, 66, 408), Rule(602, 66, 408), Rule(661, 66, 408), Rule(799, 66, 408),
                                          Rule(37, 472, 540), Rule(661, 472, 540)), ())
        kept = dropped(found, {'continued': [279]})
        self.assertEqual([r for r in kept.vertical if r not in found.vertical], [Rule(661, 66, 473)])

    def test_only_the_columns_of_the_declared_page_are_moved(self):
        found = PageRules(77, 842, 595, (Rule(36.5, 66, 167),), (Rule(67, 36, 802),))
        kept = dropped(found, {'moved': [{'page': 77, 'by': -.5}]})
        self.assertEqual((kept.vertical, kept.horizontal), ((Rule(36, 66, 167),), found.horizontal))
        self.assertEqual(dropped(found, {'moved': [{'page': 78, 'by': -.5}]}), found)


if __name__ == '__main__':
    unittest.main()
