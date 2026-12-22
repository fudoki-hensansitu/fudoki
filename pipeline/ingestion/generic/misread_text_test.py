import unittest

from ingestion.generic.observe import Page, Word
from ingestion.generic.repair import repair


def names(repairs, *texts):
    page = Page(1, 600, 800, [Word(text, 100, 100 + 30 * i, 100 + 10 * len(text), 110 + 30 * i)
                              for i, text in enumerate(texts)], [])
    pages, _ = repair(None, [page], frozenset(repairs))
    return [word.text for word in pages[0].words]


class MisreadTextTest(unittest.TestCase):
    def test_a_document_without_the_declaration_keeps_its_print(self):
        printed = ['認知症地域支援・ケア向上事業', 'へき地医療運営費等補助金', '成果連動型']
        self.assertEqual(names([], *printed), printed)

    def test_the_declared_document_repairs_misreadings_but_not_a_correct_word(self):
        self.assertEqual(names(['misread_text'], '後期商齢者支援金', '道路上事', '地域力向上事業'),
                         ['後期高齢者支援金', '道路工事', '地域力向上事業'])


if __name__ == '__main__':
    unittest.main()
