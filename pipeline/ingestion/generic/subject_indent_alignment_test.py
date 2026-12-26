import unittest
from types import SimpleNamespace

from ingestion.generic.layout import Glyph
from ingestion.generic.patterns import building
from ingestion.generic.patterns.subject.indent import align, alignment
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


class SubjectIndentAlignTest(unittest.TestCase):
    def align_case(self, codes, one_width, quirks):
        group = Group([], '科目', True, mode='indent')
        kept = [Item(group, 1, [[glyph(code, x0)]], code, '', x0, level=2) for code, x0 in codes]
        with building({'quirks': quirks} if quirks is not None else None):
            align(SimpleNamespace(ocr=False), group, kept, (one_width, True, set(), False))
        return {item.code: item.indent for item in kept}

    def test_two_digit_code_shifts_by_one_width_without_the_across_quirk(self):
        found = self.align_case([('5', 70.5), ('10', 64.3)], 7.2, None)
        self.assertEqual(found, {'5': 70.5, '10': 71.5})

    def test_two_digit_code_shifts_once_when_the_across_quirk_is_present(self):
        found = self.align_case([('5', 70.5), ('10', 64.3)], 7.2, {'codes_across_level_rules': 4.5})
        self.assertEqual(found, {'5': 70.5, '10': 68.8})


if __name__ == '__main__':
    unittest.main()
