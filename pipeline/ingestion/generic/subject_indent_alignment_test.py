import unittest
from types import SimpleNamespace

from ingestion.generic.layout import Glyph
from ingestion.generic.patterns.subject.indent import alignment
from ingestion.generic.tree import Group, Item


def glyph(text: str, x0: float, width: float = 5.5) -> Glyph:
    return Glyph(text, x0, 0.0, x0 + width, 10.0, 1, 0.0)


def item(code: str, x0: float) -> Item:
    group = Group([], '科目', True, mode='indent')
    return Item(group, 1, [[glyph(code, x0)]], code, '', x0, level=2)


def all_items(codes: list[tuple[str, float]]) -> list:
    group = Group([], '科目', True, mode='indent')
    found = {id(group): [item(code, x0) for code, x0 in codes]}
    return [(SimpleNamespace(ocr=False), [group], found)]


class SubjectIndentAlignmentTest(unittest.TestCase):
    def test_two_right_aligned_two_digit_codes_count_as_right_set(self):
        codes = [('1', 81.8), ('2', 81.8), ('3', 81.8), ('10', 76.3), ('11', 76.3)]
        _, codes_set_right, _, _ = alignment(all_items(codes), True)
        self.assertTrue(codes_set_right)

    def test_one_right_aligned_two_digit_code_does_not_count(self):
        codes = [('1', 81.8), ('2', 81.8), ('3', 81.8), ('10', 76.3)]
        _, codes_set_right, _, _ = alignment(all_items(codes), True)
        self.assertFalse(codes_set_right)

    def test_three_right_aligned_two_digit_codes_count_as_right_set(self):
        codes = [('1', 81.8), ('2', 81.8), ('10', 76.3), ('11', 76.3), ('12', 76.3)]
        _, codes_set_right, _, _ = alignment(all_items(codes), True)
        self.assertTrue(codes_set_right)

    def test_left_aligned_two_digit_codes_do_not_count_as_right_set(self):
        codes = [('1', 81.8), ('2', 81.8), ('10', 81.8), ('11', 81.8)]
        _, codes_set_right, _, _ = alignment(all_items(codes), True)
        self.assertFalse(codes_set_right)


if __name__ == '__main__':
    unittest.main()
