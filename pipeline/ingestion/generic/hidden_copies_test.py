import unittest
from pathlib import Path

from ingestion.generic.pdf_words import Word, drop_hidden_copies


class TwinAmountColumnsTest(unittest.TestCase):
    def test_equal_figures_in_neighbouring_columns_are_kept(self):
        words = []
        for row in range(60):
            y = 100.0 + row * 10
            words += [Word(f'科目{row}', 40.0, y, 80.0, y + 8), Word(f'{row + 1},000', 232.0, y, 262.0, y + 8),
                      Word(f'{row + 1},000', 300.0, y, 330.0, y + 8),
                      Word(f'{row + 1},000', 368.0, y, 398.0, y + 8), Word('円', 400.0, y, 408.0, y + 8)]
        self.assertEqual(drop_hidden_copies(Path('/nonexistent.pdf'), 1, 595.0, words), words)


if __name__ == '__main__':
    unittest.main()
