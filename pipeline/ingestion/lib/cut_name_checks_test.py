import unittest

from ingestion.lib.cut_name_checks import cut_names, lone_names
from ingestion.lib.text_checks import chars_of


def line(text: str, x: float, y: float):
    return chars_of(1, (x, y, x + 8 * len(text), y + 8), text)


def node(key: str, name: str, x: float, y: float, bottom: float | None = None, code: str | None = None, axis: str = '説明') -> dict:
    return {'node_key': key, 'parent_node_key': None, 'axis_header': axis, 'code_text': code, 'name_text': name, 'physical_page': 1,
            'x0': x, 'y0': y, 'x1': x + 8 * len(name) + 8, 'y1': (bottom or y) + 8}


NAMES = [('a', '道路維持事業費', 200), ('b', '公園整備事業費', 220), ('c', '学校給食事業費', 240), ('d', '業務委託料', 260)]


class CutNamesTest(unittest.TestCase):
    def cuts(self, printed, nodes):
        chars = [char for _, name, y in NAMES for char in line(name, 60, y)] + [char for item in printed for char in line(*item)]
        rows = [node(key, name, 60, y) for key, name, y in NAMES] + nodes
        return [(cut['kind'], cut['name']) for cut in cut_names(chars, rows, [])]

    def test_a_name_that_starts_inside_a_word_is_cut(self):
        self.assertEqual(self.cuts([('4高齢者活用支援事', 60, 100), ('業費', 68, 112)],
                                   [node('x', '高齢者活用支援事', 60, 100, code='4'), node('y', '業費', 68, 112)]), [('head', '業費')])

    def test_a_second_line_that_no_row_holds_is_cut(self):
        self.assertEqual(self.cuts([('高齢者活用支援事', 60, 100), ('業費', 68, 112)], [node('x', '高齢者活用支援事', 60, 100)]),
                         [('tail', '高齢者活用支援事')])

    def test_a_name_read_over_two_lines_is_whole(self):
        self.assertEqual(self.cuts([('高齢者活用支援事', 60, 100), ('業費', 68, 112)],
                                   [node('x', '高齢者活用支援事業費', 60, 100, 112)]), [])

    def test_the_next_name_is_whole(self):
        self.assertEqual(self.cuts([('道路維持事業費', 60, 100), ('業務委託料', 60, 112)],
                                   [node('x', '道路維持事業費', 60, 100), node('y', '業務委託料', 60, 112)]), [])


class LoneNamesTest(unittest.TestCase):
    def test_a_row_without_amount_or_children_is_lone(self):
        rows = [node('head', '総務費', 60, 100), {**node('child', '報酬', 68, 112), 'parent_node_key': 'head'},
                node('cut', '高齢者活用支援事', 60, 130, code='4'), node('rest', '業費', 68, 142)]
        amounts = [{'node_key': 'child'}, {'node_key': 'rest'}]
        self.assertEqual([(item['name'], item['next']) for item in lone_names(rows, amounts)], [('4高齢者活用支援事', '業費')])


if __name__ == '__main__':
    unittest.main()
