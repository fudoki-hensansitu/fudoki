import unittest

import numpy as np

from ingestion.lib.scan_ocr import ink_lines, numbered_parts, on_lines, parted


def printed(*marks, height=120, width=300):
    ink = np.zeros((height, width), bool)
    for y0, y1, x0, x1 in marks:
        ink[y0:y1, x0:x1] = True
    return ink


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

    def test_what_is_printed_apart_on_a_line_is_read_apart(self):
        ink = printed((10, 40, 20, 50), (10, 40, 54, 84), (10, 40, 120, 150), (10, 40, 260, 290))
        self.assertEqual([line[2:4] for line in parted(ink, (10, 40, 20, 290, True))], [(20, 84), (120, 150), (260, 290)])

    def test_a_row_left_unread_keeps_what_was_detected_there(self):
        lines = [line[:2] for line in ink_lines(printed((10, 40, 20, 230), (60, 68, 20, 230)), 30)]
        self.assertEqual([on_lines(middle, lines) for middle in (25, 64)], [True, False])


if __name__ == '__main__':
    unittest.main()
