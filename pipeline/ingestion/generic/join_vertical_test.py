import unittest

from ingestion.generic.observe import Page, Rule, Word
from ingestion.generic.repair import repair


def texts(page):
    pages, _ = repair(None, [page], frozenset())
    return sorted(word.text for word in pages[0].words)


class JoinVerticalTest(unittest.TestCase):
    def test_a_staggered_header_in_a_ruled_cell_is_not_read_as_vertical(self):
        words = [
            Word('補', 238.2, 493.9, 247.7, 503.3),
            Word('正', 302.7, 493.9, 312.2, 503.3),
            Word('予', 238.2, 504.4, 247.7, 513.9),
            Word('算', 270.5, 504.4, 280.0, 513.9),
            Word('額', 302.7, 504.4, 312.2, 513.9),
        ]
        rules = [Rule(236.6, 477.8, 236.6, 736.3), Rule(313.8, 477.8, 313.8, 736.3)]
        self.assertEqual(texts(Page(246, 595, 842, words, rules)),
                         ['予', '正', '算', '補', '額'])

    def test_a_lone_vertical_word_still_joins(self):
        words = [Word('歳', 100, 100, 109, 109), Word('出', 100, 110, 109, 119)]
        self.assertEqual(texts(Page(1, 595, 842, words, [])), ['歳出'])


if __name__ == '__main__':
    unittest.main()
