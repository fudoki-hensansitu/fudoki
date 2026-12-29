import unittest

from ingestion.generic.layout import Band, Glyph, Logical, normalize, text
from ingestion.generic.patterns.layout.running_titles import carried_names, title, title_segments


def glyph(text: str, x0: float, y0: float, height: float = 8.0) -> Glyph:
    return Glyph(text, x0, y0, x0 + height * len(text), y0 + height, 1, 0.0)


class TitleSegmentsTest(unittest.TestCase):
    def test_a_unit_note_split_across_runs_is_dropped(self):
        runs = [[glyph('(項)', 60.0, 100.0)], [glyph('1', 84.0, 100.0)], [glyph('議会費', 95.0, 100.0)],
                [glyph('（単位', 733.0, 100.0)], [glyph('千円）', 773.0, 100.0)]]
        segments = title_segments(runs)
        self.assertEqual([normalize(text(g)) for segment in segments for g in segment], ['(項)', '1', '議会費'])

    def test_a_unit_note_in_one_run_is_dropped(self):
        runs = [[glyph('(項)', 60.0, 100.0)], [glyph('1', 84.0, 100.0)], [glyph('議会費', 95.0, 100.0)],
                [glyph('(単位千円)', 733.0, 100.0)]]
        segments = title_segments(runs)
        self.assertEqual([normalize(text(g)) for segment in segments for g in segment], ['(項)', '1', '議会費'])

    def test_a_title_without_a_unit_note_is_kept(self):
        runs = [[glyph('(項)', 60.0, 100.0)], [glyph('1', 84.0, 100.0)], [glyph('議会費', 95.0, 100.0)]]
        segments = title_segments(runs)
        self.assertEqual([normalize(text(g)) for segment in segments for g in segment], ['(項)', '1', '議会費'])

    def test_an_abolished_kou_on_the_kan_line_is_its_own_title(self):
        runs = [[glyph('（款）', 60.0, 100.0)], [glyph('2', 84.0, 100.0)], [glyph('地方譲与税', 95.0, 100.0)],
                [glyph('（地方道路譲与税）', 296.0, 100.0)], [glyph('廃項', 406.0, 100.0)]]
        segments = title_segments(runs)
        self.assertEqual(len(segments), 2)
        self.assertEqual(title([g for segment in segments[1:] for run in segment for g in run]),
                         ('項', None, '地方道路譲与税'))
        self.assertEqual(title([g for run in segments[0] for g in run]), ('款', '2', '地方譲与税'))

    def test_a_codeless_paren_level_title_is_its_own_title(self):
        runs = [[glyph('（款）', 60.0, 100.0)], [glyph('（保健事業費）', 84.0, 100.0)]]
        segments = title_segments(runs)
        self.assertEqual(len(segments), 1)
        self.assertEqual(title([g for run in segments[0] for g in run]), ('款', None, '(保健事業費)'))


class CarriedNamesTest(unittest.TestCase):
    def test_an_amount_band_with_an_empty_header_does_not_crash(self):
        subject = Band(50.0, 170.0, 1, ('款',), [90.0, 130.0], 90.0, 130.0,
                       words=[glyph('総務費', 52.0, 100.0)], kind='label')
        amount = Band(170.0, 250.0, 1, (), [170.0, 250.0], 90.0, 130.0,
                      words=[glyph('1,000', 180.0, 100.0)], kind='amount')
        logical = Logical(pages=[1], bands=[subject, amount], unit='千円', outside=[])
        self.assertEqual(carried_names(logical), [])


if __name__ == '__main__':
    unittest.main()
