import unittest

import numpy as np

from ingestion.lib.scan_ocr import ink_lines, numbered_parts, split_head_counts


def printed(*marks, height=120, width=300):
    ink = np.zeros((height, width), bool)
    for y0, y1, x0, x1 in marks:
        ink[y0:y1, x0:x1] = True
    return ink


def word(name, text, x0, x1):
    return {'id': name, 'kind': 'word', 'parent_id': 'r', 'raw_text': text, 'bbox_pdf_pt': [x0, 0, x1, 9]}


class InkLines(unittest.TestCase):
    def test_a_number_centred_beside_two_lines_is_read_apart_from_them(self):
        ink = printed((10, 40, 60, 90), (10, 40, 200, 230), (44, 74, 60, 90), (44, 74, 200, 230), (27, 57, 20, 32), (27, 57, 35, 47))
        self.assertEqual(ink_lines(ink, 30), [(10, 40, 60, 230, False), (27, 57, 20, 60, False), (44, 74, 60, 230, False)])

    def test_a_line_alone_is_kept_whole(self):
        self.assertEqual(ink_lines(printed((10, 40, 20, 32), (10, 40, 60, 230)), 30), [(10, 40, 20, 230, True)])

    def test_the_number_of_a_line_is_split_and_an_amount_is_not(self):
        ink = printed((0, 30, 20, 32), (0, 30, 35, 47), (0, 30, 60, 90), height=30, width=90)
        self.assertEqual(numbered_parts('11役', ink, (0, 0, 90, 30)), [('11', (0, 0, 60, 30)), ('役', (60, 0, 90, 30))])
        self.assertEqual(numbered_parts('11,507', ink, (0, 0, 90, 30)), [('11,507', (0, 0, 90, 30))])


class HeadCounts(unittest.TestCase):
    def split(self, text, words):
        page = {'page_number': 1, 'regions': [{'id': 'a', 'observations': [
            {'id': 'r', 'kind': 'region', 'parent_id': None, 'raw_text': text, 'bbox_pdf_pt': [0, 0, 70, 9]}, *words]}]}
        split_head_counts(page)
        return [o['raw_text'] for region in page['regions'][1:] for o in region['observations']]

    def test_a_count_printed_apart_is_split(self):
        self.assertEqual(self.split('職員費54人', [word('a', '職員費', 0, 27), word('b', '54', 40, 48), word('c', '人', 49, 58)]),
                         ['職員費', '54人'])

    def test_a_count_inside_a_name_is_kept(self):
        self.assertEqual(self.split('定員54人', [word('a', '定員', 0, 18), word('b', '54', 19, 27), word('c', '人', 28, 37)]), [])


if __name__ == '__main__':
    unittest.main()
