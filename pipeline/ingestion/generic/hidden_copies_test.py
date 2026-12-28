import unittest
from pathlib import Path

from ingestion.generic.pdf_words import Word, _collapse_near_duplicates, _hidden_shift, _shift_pairs, drop_hidden_copies


def _shifted_page() -> list[Word]:
    words = []
    for row in range(60):
        y = 100.0 + row * 24
        words += [Word(f'科目{row}', 40.0, y, 80.0, y + 8), Word(f'科目{row}', 40.0, y + 11.2, 80.0, y + 19.2),
                  Word(f'科目{row}', 54.3, y + 11.2, 94.3, y + 19.2)]
    return words


class DiagonalShiftTest(unittest.TestCase):
    def test_diagonal_and_vertical_shifts_are_detected(self):
        words = _shifted_page()
        found = _hidden_shift(words, 595.0)
        self.assertIsNotNone(found)
        self.assertIn(found[0], [(14.3, 11.2), (0.0, 11.2), (14.3, 0.0)])
        self.assertEqual(len(found[1]), 60)

    def test_shift_pairs_cover_both_halves(self):
        words = _shifted_page()
        pairs = _shift_pairs(words, 595.0, (0.0, 11.2))
        self.assertEqual(len(pairs), 60)


class NearDuplicateTest(unittest.TestCase):
    def test_same_text_at_almost_the_same_place_collapses(self):
        words = [Word('円', 543.9, 77.0, 553.9, 93.2), Word('円', 544.0, 80.5, 553.9, 90.4),
                 Word('円', 749.4, 77.0, 759.4, 93.2)]
        self.assertEqual(_collapse_near_duplicates(words), [words[0], words[2]])

    def test_same_text_on_neighbouring_lines_is_kept(self):
        words = [Word('円', 100.0, 100.0, 110.0, 108.0), Word('円', 100.0, 116.0, 110.0, 124.0)]
        self.assertEqual(_collapse_near_duplicates(words), words)

    def test_wrapped_name_ending_on_the_next_line_is_kept(self):
        words = [Word('料', 526.35, 204.71, 530.27, 208.63), Word('料', 526.35, 209.15, 530.27, 213.07)]
        self.assertEqual(_collapse_near_duplicates(words), words)

    def test_same_text_on_adjacent_rows_with_touching_boxes_is_kept(self):
        words = [Word('│', 59.64, 256.73, 60.64, 266.72), Word('│', 59.64, 266.69, 60.64, 276.68)]
        self.assertEqual(_collapse_near_duplicates(words), words)


class TwinAmountColumnsTest(unittest.TestCase):
    def test_equal_figures_in_neighbouring_columns_are_kept(self):
        words = []
        for row in range(60):
            y = 100.0 + row * 10
            words += [Word(f'科目{row}', 40.0, y, 80.0, y + 8), Word(f'{row + 1},000', 232.0, y, 262.0, y + 8),
                      Word(f'{row + 1},000', 300.0, y, 330.0, y + 8),
                      Word(f'{row + 1},000', 368.0, y, 398.0, y + 8), Word('円', 400.0, y, 408.0, y + 8)]
        self.assertEqual(drop_hidden_copies(Path('/nonexistent.pdf'), 1, 595.0, words), words)


class RowRepeatTest(unittest.TestCase):
    def test_same_amount_on_consecutive_rows_is_not_a_hidden_copy(self):
        words = []
        for row, y in enumerate((163.2, 191.3, 219.4, 247.5)):
            words += [Word('144,824,201,000', 62.0, y, 140.0, y + 8),
                      Word('144,824,201,000', 144.4, y, 222.4, y + 8)]
        self.assertIsNone(_hidden_shift(words, 841.89))
        self.assertEqual(drop_hidden_copies(Path('/nonexistent.pdf'), 1, 841.89, words), words)

    def test_repeated_rule_characters_are_not_a_hidden_copy(self):
        words = []
        for row in range(10):
            y = 100.0 + row * 16
            words += [Word('┃', 283.4, y, 287.4, y + 8), Word('0┃', 240.0, y, 280.0, y + 8),
                      Word(f'科目{row}', 40.0, y, 80.0, y + 8)]
        pairs = _shift_pairs(words, 595.3, (0.0, 16.0))
        self.assertEqual(len(pairs), 9)
        self.assertTrue(all(words[a].text == '0┃' for a, _ in pairs))
        self.assertEqual(drop_hidden_copies(Path('/nonexistent.pdf'), 1, 595.3, words), words)


if __name__ == '__main__':
    unittest.main()
