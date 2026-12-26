import unittest

from ingestion.lib.note_drop_checks import check_note_drop


def node(key: str, name: str, axis: str = '科目', level: str = '目', parent: str | None = None,
         page: int = 1) -> dict:
    return {'node_key': key, 'name_text': name, 'axis_header': axis, 'level_header': level,
            'physical_page': page, 'parent_node_key': parent}


def amt(key: str, header: str, value: int, unit: str = '千円') -> dict:
    return {'node_key': key, 'header_path': header, 'amount_text': str(value), 'unit_text': unit}


def initial_table(rows: list[dict], amounts: list[dict], axis: str = '説明') -> tuple[list[dict], list[dict]]:
    rows = [node('detail', axis, axis=axis, level=axis)] + rows
    return rows, amounts


class NoteDropTest(unittest.TestCase):
    def kinds(self, rows, amounts, document_kind='initial'):
        return [(item['kind'], item['name']) for item in check_note_drop(rows, amounts, document_kind)]

    def test_a_moku_whose_notes_sum_to_its_amount_is_a_dropped_project(self):
        rows, amounts = initial_table(
            [node('a', '心身障害児福祉費'), node('b', '○心身障害児福祉費', axis='注記', parent='a'),
             node('c', '保健師設置費'), node('d', '○保健師設置費', axis='注記', parent='c')],
            [amt('a', '本年度', 1960), amt('b', '注記金額', 1960),
             amt('c', '本年度', 325167), amt('d', '注記金額', 325167)])
        self.assertEqual(self.kinds(rows, amounts),
                         [('dropped_project', '心身障害児福祉費'), ('dropped_project', '保健師設置費')])

    def test_a_subset_of_notes_summing_to_the_amount_is_a_dropped_project(self):
        rows, amounts = initial_table(
            [node('a', '監査委員費'), node('b', '○監査委員費', axis='注記', parent='a'),
             node('c', '○旅費', axis='注記', parent='a')],
            [amt('a', '本年度', 103593), amt('b', '注記金額', 97107), amt('c', '注記金額', 6486)])
        found = check_note_drop(rows, amounts, 'initial')
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]['matched_names'], ['○旅費', '○監査委員費'])

    def test_a_project_and_its_setsu_both_falling_into_notes_is_a_dropped_project(self):
        rows, amounts = initial_table(
            [node('a', '公平委員会費'), node('b', '○公平委員会費', axis='注記', parent='a'),
             node('c', '○公平委員会給', axis='注記', parent='a')],
            [amt('a', '本年度', 2147), amt('b', '注記金額', 2147), amt('c', '注記金額', 2147)])
        self.assertEqual(self.kinds(rows, amounts), [('dropped_project', '公平委員会費')])

    def test_a_funding_shaped_note_does_not_hide_a_dropped_project(self):
        rows, amounts = initial_table(
            [node('a', 'し尿処理費'), node('b', '○し尿処理費', axis='注記', parent='a'),
             node('c', '浄化センターし尿等処理負担金', axis='注記', parent='a')],
            [amt('a', '本年度', 899743), amt('b', '注記金額', 899743),
             amt('c', '注記金額', 14798)])
        self.assertEqual(self.kinds(rows, amounts), [('dropped_project', 'し尿処理費')])

    def test_a_single_note_named_like_an_interest_payment_is_a_dropped_project(self):
        rows, amounts = initial_table(
            [node('a', '利子'), node('b', '○長期債償還利子', axis='注記', parent='a')],
            [amt('a', '本年度', 43), amt('b', '注記金額', 43)])
        self.assertEqual(self.kinds(rows, amounts), [('dropped_project', '利子')])

    def test_a_fund_interest_note_is_funding_not_a_dropped_project(self):
        rows, amounts = initial_table(
            [node('a', '利子'), node('b', '○財政調整基金利子', axis='注記', parent='a')],
            [amt('a', '本年度', 50000), amt('b', '注記金額', 50000)])
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_a_moku_with_detail_rows_is_not_a_dropped_project(self):
        rows, amounts = initial_table(
            [node('a', '総務費'), node('b', '○総務費', axis='説明', parent='a'),
             node('c', '○国庫支出金', axis='注記', parent='a')],
            [amt('a', '本年度', 100), amt('b', '本年度', 100), amt('c', '注記金額', 100)])
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_a_moku_with_only_funding_notes_is_not_a_dropped_project(self):
        rows, amounts = initial_table(
            [node('a', '一般被保険者療養給付費'), node('b', '○県支出金', axis='注記', parent='a'),
             node('c', '○療養給付費', axis='節', parent='a')],
            [amt('a', '本年度', 9271595), amt('b', '注記金額', 9271595)])
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_notes_that_do_not_add_up_to_the_amount_are_not_dropped_projects(self):
        rows, amounts = initial_table(
            [node('a', '総務費'), node('b', '○総務費', axis='注記', parent='a'),
             node('c', '○旅費', axis='注記', parent='a')],
            [amt('a', '本年度', 100), amt('b', '注記金額', 30), amt('c', '注記金額', 40)])
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_a_zero_amount_moku_with_notes_is_not_a_dropped_project(self):
        rows, amounts = initial_table(
            [node('a', '（土地取得費）'), node('b', '○土地取得費', axis='注記', parent='a')],
            [amt('a', '本年度', 0), amt('b', '注記金額', 60780569)])
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_a_reserve_moku_with_no_children_is_not_a_dropped_project(self):
        rows, amounts = initial_table([node('a', '予備費')], [amt('a', '本年度', 500000)])
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_a_table_without_a_detail_axis_is_not_checked(self):
        rows = [node('a', '総務費'), node('b', '○総務費', axis='注記', parent='a')]
        amounts = [amt('a', '本年度', 100), amt('b', '注記金額', 100)]
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_a_settlement_moku_uses_the_executed_amount(self):
        rows, amounts = initial_table(
            [node('a', '総務費'), node('b', '○総務費', axis='注記', parent='a')],
            [amt('a', '支出済額', 100), amt('b', '注記金額', 100)])
        self.assertEqual(self.kinds(rows, amounts, 'settlement'),
                         [('dropped_project', '総務費')])

    def test_a_setsu_child_does_not_count_as_detail_when_a_description_axis_exists(self):
        rows, amounts = initial_table(
            [node('a', '総務費'), node('b', '○総務費', axis='注記', parent='a'),
             node('c', '○報酬', axis='節', parent='a')],
            [amt('a', '本年度', 100), amt('b', '注記金額', 100)])
        self.assertEqual(self.kinds(rows, amounts), [('dropped_project', '総務費')])

    def test_a_setsu_child_counts_as_detail_when_no_other_detail_axis_exists(self):
        rows, amounts = initial_table(
            [node('a', '総務費'), node('b', '○総務費', axis='注記', parent='a'),
             node('c', '○報酬', axis='節', parent='a')],
            [amt('a', '本年度', 100), amt('b', '注記金額', 100)], axis='節')
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_a_moku_without_setsu_children_is_checked_when_no_other_detail_axis_exists(self):
        rows, amounts = initial_table(
            [node('a', '総務費'), node('b', '○総務費', axis='注記', parent='a')],
            [amt('a', '本年度', 100), amt('b', '注記金額', 100)], axis='節')
        self.assertEqual(self.kinds(rows, amounts), [('dropped_project', '総務費')])

    def test_a_remarks_child_counts_as_detail_in_a_settlement_table(self):
        rows, amounts = initial_table(
            [node('a', '議会費'), node('b', '○議会運営経費', axis='注記', parent='a'),
             node('c', '議会運営経費', axis='備考', parent='a')],
            [amt('a', '支出済額', 100), amt('b', '注記金額', 100)], axis='備考')
        self.assertEqual(self.kinds(rows, amounts, 'settlement'), [])

    def test_a_moku_without_remarks_children_is_checked_in_a_settlement_table(self):
        rows, amounts = initial_table(
            [node('a', '議会費'), node('b', '○議会運営経費', axis='注記', parent='a')],
            [amt('a', '支出済額', 100), amt('b', '注記金額', 100)], axis='備考')
        self.assertEqual(self.kinds(rows, amounts, 'settlement'), [('dropped_project', '議会費')])

    def test_more_than_twenty_notes_are_only_checked_as_a_whole(self):
        notes = [node(f'n{i}', f'○注記{i}', axis='注記', parent='a') for i in range(21)]
        amounts = [amt('a', '本年度', 5)] + [amt(f'n{i}', '注記金額', 1) for i in range(21)]
        rows, amounts = initial_table([node('a', '総務費'), *notes], amounts)
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_a_priced_transfer_note_in_an_initial_table_is_flagged(self):
        rows, amounts = initial_table(
            [node('a', '総務費'), node('b', '○予備費', axis='注記', parent='a')],
            [amt('a', '本年度', 500000), amt('b', '注記金額', 100000)])
        self.assertEqual(self.kinds(rows, amounts), [('transfer_note', '○予備費')])

    def test_an_unpriced_transfer_note_is_not_flagged(self):
        rows, amounts = initial_table(
            [node('a', '総務費'), node('b', '○予備費', axis='注記', parent='a')],
            [amt('a', '本年度', 500000)])
        self.assertEqual(self.kinds(rows, amounts), [])

    def test_a_priced_transfer_note_in_a_settlement_table_is_not_flagged(self):
        rows, amounts = initial_table(
            [node('a', '総務費'), node('b', '○予備費', axis='注記', parent='a')],
            [amt('a', '支出済額', 500000), amt('b', '注記金額', 100000)])
        self.assertEqual(self.kinds(rows, amounts, 'settlement'), [])
