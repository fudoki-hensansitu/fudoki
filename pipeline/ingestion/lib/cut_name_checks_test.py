import unittest

from ingestion.lib.cut_name_checks import check_names, cut_names
from ingestion.lib.node_tables import NodeTables


def node(key: str, name: str, y0: float, code: str = '', x0: float = 60.0, x1: float = 160.0) -> dict:
    return {'node_key': key, 'name_text': name, 'code_text': code, 'axis_header': '説明', 'physical_page': 1,
            'x0': x0, 'y0': y0, 'x1': x1, 'y1': y0 + 8, 'parent_node_key': None}


class CutNamesTest(unittest.TestCase):
    def found(self, rows: list[dict], priced: set[str]) -> list[tuple[str, str]]:
        return [(item['name'], item['next']) for item in cut_names(rows, [{'node_key': key} for key in priced])]

    def test_a_numbered_row_without_amount_is_cut_from_the_amount_below(self):
        rows = [node('a', '高齢者活用支援事', 100, '4'), node('b', '業費', 112, x0=68)]
        self.assertEqual(self.found(rows, {'b'}), [('4高齢者活用支援事', '業費')])

    def test_a_heading_with_its_own_rows_is_whole(self):
        rows = [node('a', '総務費', 100, '1'), {**node('b', '報酬', 112, x0=68), 'parent_node_key': 'a'},
                {**node('c', '旅費', 124, x0=68), 'parent_node_key': 'a'}]
        self.assertEqual(self.found(rows, {'b', 'c'}), [])

    def test_the_rest_of_a_name_read_as_its_only_child_is_cut(self):
        rows = [node('a', '国庫補助金過年度', 100, '1'), {**node('b', '返還金', 112, x0=68), 'parent_node_key': 'a'},
                node('c', '報酬', 140, '2'), node('d', '旅費', 160, '3')]
        self.assertEqual(self.found(rows, {'b', 'c', 'd'}), [('1国庫補助金過年度', '返還金')])

    def test_a_complete_setsu_name_is_not_cut(self):
        rows = [node('a', '報酬', 100, '1'), {**node('b', '臨時事務員報酬', 112, x0=68), 'parent_node_key': 'a'},
                node('c', '旅費', 140, '2'), node('d', '需用費', 160, '3')]
        self.assertEqual(self.found(rows, {'b', 'c', 'd'}), [])

    def test_a_heading_among_headings_may_have_one_row(self):
        rows = [node('a', '一般職給料', 100, '2'), {**node('b', '一般職給料', 112, x0=68), 'parent_node_key': 'a'},
                node('c', '報酬', 140, '1')]
        self.assertEqual(self.found(rows, {'b'}), [])

    def test_an_unnumbered_row_is_cut_only_when_it_fills_the_column(self):
        self.assertEqual(self.found([node('a', '指定管理', 100), node('b', '委託料', 112)], {'b'}), [('指定管理', '委託料')])
        self.assertEqual(self.found([node('a', '注', 100, x1=80), node('b', '委託料', 112)], {'b'}), [])


class CheckNamesTest(unittest.TestCase):
    ROWS = [node('a', '高齢者活用支援事', 100, '4'), node('b', '業費', 112, x0=68)]
    WHOLE = [{'page': 1, 'name': '4高齢者活用支援事', 'reason': '見出し'}]

    def check(self, priced: set[str], own: list[dict], sibling: list[dict], origin: str = 'a') -> None:
        conversion = {'inputs': [{'sha256': 'a'}], 'whole_names': own}
        document = {'conversions': [conversion, {'inputs': [{'sha256': origin}], 'whole_names': sibling}]}
        check_names(document, conversion, NodeTables(self.ROWS, [{'node_key': key} for key in priced]))

    def test_a_cut_name_stops_the_table(self):
        with self.assertRaisesRegex(ValueError, '1頁 「4高齢者活用支援事」と「業費」'):
            self.check({'b'}, [], [])

    def test_a_name_declared_whole_passes_in_every_conversion_of_the_same_original(self):
        self.check({'b'}, self.WHOLE, [])
        self.check({'b'}, [], self.WHOLE)
        with self.assertRaisesRegex(ValueError, '1頁'):
            self.check({'b'}, [], self.WHOLE, origin='b')

    def test_a_declaration_that_matches_no_name_stops_its_conversion(self):
        with self.assertRaisesRegex(ValueError, 'whole_names match no name'):
            self.check({'a', 'b'}, self.WHOLE, [])
        self.check({'a', 'b'}, [], self.WHOLE)


if __name__ == '__main__':
    unittest.main()
