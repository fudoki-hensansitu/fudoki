import unittest

from ingestion.lib.cut_name_checks import check_names, cut_names, overrun_names, turned_names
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


class OverrunNamesTest(unittest.TestCase):
    ROWS = [node('a', '住民記録システム保守委', 100), node('b', '窓口案内板の借上料', 140), node('c', '消耗品', 160, x1=90)]

    def found(self, text: str, y0: float = 112, x1: float = 80.0) -> list[tuple[str, str]]:
        dropped = [{'page': 1, 'text': text, 'x0': 60.0, 'y0': y0, 'x1': x1, 'y1': y0 + 8}]
        return [(item['name'], item['next']) for item in overrun_names(self.ROWS, [{'node_key': key} for key in 'abc'], dropped)]

    def test_letters_dropped_under_a_name_that_fills_the_column_are_its_rest(self):
        self.assertEqual(self.found('託料'), [('住民記録システム保守委', '託料')])

    def test_letters_dropped_under_a_short_name_are_not(self):
        self.assertEqual(self.found('補充用', 172), [])

    def test_a_line_that_explains_a_whole_name_is_not(self):
        rows = [node('a', '児童養護施設の運営委託費', 100), node('b', '窓口案内板の借上料', 140)]
        dropped = [{'page': 1, 'text': text, 'x0': 60.0, 'y0': 112, 'x1': 120.0, 'y1': 120} for text in ('児童養護施設', '公園の改修工事')]
        self.assertEqual(overrun_names(rows, [{'node_key': key} for key in 'ab'], dropped), [])

    def test_letters_under_a_short_name_are_its_rest_where_every_line_is_priced(self):
        rows = [node(str(index), f'消耗品{index}', 200 + 12 * index, x1=90) for index in range(20)] + [node('a', '財政調整基金', 100, x1=100)]
        dropped = [{'page': 1, 'text': '積立金', 'x0': 60.0, 'y0': 112, 'x1': 80.0, 'y1': 120}]
        self.assertEqual([item['next'] for item in overrun_names(rows, [{'node_key': row['node_key']} for row in rows], dropped)], ['積立金'])

    def test_a_department_a_heading_and_a_misread_mark_are_not(self):
        self.assertEqual([self.found(text) for text in ('保険年金課', '特定財源の説明', '工', '・機器の点検')], [[]] * 4)


class TurnedNamesTest(unittest.TestCase):
    def found(self, name: str, text: str, above: list[dict] = ()) -> list[tuple[int, str, str]]:
        rows = [node('a', name, 700, '1'), *above, {**node('b', '寄附金', 124, '2'), 'physical_page': 2}]
        dropped = [{'page': 2, 'text': text, 'x0': 68.0, 'y0': 100, 'x1': 76.0, 'y1': 108}]
        return [(item['page'], item['name'], item['next']) for item in turned_names(rows, dropped)]

    def test_the_last_letter_at_the_top_of_the_next_page_is_the_rest_of_the_name(self):
        self.assertEqual(self.found('社会福祉基金繰入', '金'), [(1, '1社会福祉基金繰入', '金')])

    def test_a_finished_name_a_word_and_a_letter_under_another_name_are_not(self):
        self.assertEqual(self.found('社会福祉基金繰入金', '金'), [])
        self.assertEqual(self.found('社会福祉基金繰入', '総務課'), [])
        self.assertEqual(self.found('社会福祉基金繰入', '金', [{**node('c', '減債基金繰入', 88, '3'), 'physical_page': 2}]), [])


class CheckNamesTest(unittest.TestCase):
    ROWS = [node('a', '高齢者活用支援事', 100, '4'), node('b', '業費', 112, x0=68)]
    WHOLE = [{'page': 1, 'name': '4高齢者活用支援事', 'reason': '見出し'}]

    def check(self, priced: set[str], own: list[dict], sibling: list[dict], origin: str = 'a') -> str:
        conversion = {'inputs': [{'sha256': 'a'}], 'whole_names': own}
        document = {'conversions': [conversion, {'inputs': [{'sha256': origin}], 'whole_names': sibling}]}
        return ''.join(check_names(document, conversion, NodeTables(self.ROWS, [{'node_key': key} for key in priced])))

    def test_a_cut_name_is_reported(self):
        self.assertIn('1頁 「4高齢者活用支援事」と「業費」', self.check({'b'}, [], []))

    def test_dropped_letters_stop_and_whole_names_let_them_pass(self):
        rows = [node('a', '住民記録システム保守委', 100)]
        dropped = [{'page': 1, 'text': '託料', 'x0': 60.0, 'y0': 112, 'x1': 80.0, 'y1': 120}]
        check = lambda **own: ''.join(check_names({'conversions': [c := {'inputs': [{'sha256': 'a'}], **own}]}, c,
                                                  NodeTables(rows, [{'node_key': 'a'}]), dropped))
        self.assertIn('「住民記録システム保守委」と「託料」', check())
        self.assertEqual(check(whole_names=[{'page': 1, 'name': '住民記録システム保守委', 'reason': '見出し'}]), '')

    def test_a_name_declared_whole_passes_in_every_conversion_of_the_same_original(self):
        self.assertEqual(self.check({'b'}, self.WHOLE, []), '')
        self.assertEqual(self.check({'b'}, [], self.WHOLE), '')
        self.assertIn('1頁', self.check({'b'}, [], self.WHOLE, origin='b'))

    def test_a_declaration_that_matches_no_name_is_reported_by_its_conversion(self):
        self.assertIn('whole_names match no name', self.check({'a', 'b'}, self.WHOLE, []))
        self.assertEqual(self.check({'a', 'b'}, [], self.WHOLE), '')


if __name__ == '__main__':
    unittest.main()
