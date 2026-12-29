import unittest

from ingestion.generic.observe import Page, Rule
from ingestion.generic.patterns.quirks.diagonal_header_cells import adjust


def cells():
    return [((240.5, 279.7, 451.3, 517.6), '補正予算額'),
            ((279.7, 318.9, 451.3, 517.6), '予備費支出額'),
            ((318.9, 358.2, 451.3, 517.6), '流用増減額'),
            ((358.2, 410.5, 451.3, 517.6), '地方公営企業法第24条第3項の規定による支出額'),
            ((410.5, 489.0, 451.3, 517.6), '小計')]


def rules():
    return [Rule(162.0, 429.1, 162.0, 672.8),
            Rule(240.5, 451.3, 240.5, 672.8),
            Rule(279.7, 451.3, 279.7, 517.6),
            Rule(305.9, 532.3, 305.9, 672.8),
            Rule(318.9, 451.3, 318.9, 517.6),
            Rule(345.1, 532.3, 345.1, 672.8),
            Rule(358.2, 451.3, 358.2, 517.6),
            Rule(384.4, 532.3, 384.4, 672.8),
            Rule(410.5, 451.3, 410.5, 672.8),
            Rule(489.0, 451.3, 489.0, 672.8)]


class DiagonalHeaderCellsTest(unittest.TestCase):
    def test_header_cells_follow_the_body_rules_along_the_diagonal(self):
        page = Page(244, 595, 842, [], rules())
        frame = (57.1, 554.5, 429.1, 672.8, [162.0, 240.5, 279.7, 305.9, 318.9, 345.1, 358.2, 384.4, 410.5, 489.0])
        adjusted = adjust(cells(), page, frame, 518.7)
        self.assertEqual([(key[0], key[1], text) for key, text in adjusted],
                         [(240.5, 305.9, '補正予算額'),
                          (305.9, 345.1, '予備費支出額'),
                          (345.1, 384.4, '流用増減額'),
                          (384.4, 410.5, '地方公営企業法第24条第3項の規定による支出額'),
                          (410.5, 489.0, '小計')])

    def test_rules_that_continue_below_the_header_are_left_alone(self):
        page = Page(284, 595, 842, [], [Rule(212.6, 432.5, 212.6, 714.4),
                                        Rule(273.8, 432.5, 273.8, 714.4),
                                        Rule(310.6, 432.5, 310.6, 714.4)])
        frame = (57.1, 554.5, 412.7, 714.4, [139.2, 212.6, 273.8, 310.6])
        original = [((212.6, 273.8, 432.5, 492.5), '補正予算額'),
                    ((273.8, 310.6, 432.5, 492.5), '予備費支出額')]
        self.assertEqual(adjust(original, page, frame, 493.5), original)


if __name__ == '__main__':
    unittest.main()
