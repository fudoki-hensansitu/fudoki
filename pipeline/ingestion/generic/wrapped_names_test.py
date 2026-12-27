import unittest
from types import SimpleNamespace
from unittest.mock import patch

from ingestion.generic.layout import Band, Glyph, Logical, _header_bottom, normalize, text
from ingestion.generic.observe import Page, Rule, Word
from ingestion.generic.patterns import building
from ingestion.generic.tree import Group, Item, PricedRows, items, join_codeless_tails, join_heads_above_codes, join_last_lines, join_page_tails, join_transfer_tails, priced_rows, subject_items, text_edges


def glyph(text: str, x0: float, y0: float, height: float = 8.0) -> Glyph:
    return Glyph(text, x0, y0, x0 + height * len(text), y0 + height, 1, 0.0)


def group(words: list[Glyph], subject: bool = False) -> Group:
    band = Band(50.0, 300.0, 1, ('説明',), [90.0, 130.0], 90.0, 130.0, words=words, kind='label')
    return Group([band], '説明', subject)


class UnclosedBracketTest(unittest.TestCase):
    def test_a_line_under_a_name_left_open_continues_it(self):
        words = [glyph('利用料（第', 60.0, 100.0), glyph('86', 260.0, 100.0, 4.0), glyph('一小学校）', 60.0, 112.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')], ['利用料(第一小学校)'])

    def test_a_line_opening_its_own_bracket_stays_apart(self):
        words = [glyph('（冷凍庫１台', 60.0, 100.0), glyph('693', 260.0, 100.0, 4.0), glyph('（オーブン', 60.0, 112.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')], ['(冷凍庫1台', '(オーブン'])

    def test_a_line_with_its_amount_beside_the_column_stays_apart(self):
        words = [glyph('利用料（第', 60.0, 100.0), glyph('86', 260.0, 100.0, 4.0), glyph('保守料', 60.0, 112.0)]
        column = [glyph('40', 320.0, 112.0)]
        settings = {'quirks': {'amounts_beside_names': True}}
        names = [item.name for item in items(group(words), '説明', settings=settings, column_amounts=column)]
        self.assertEqual(names, ['利用料(第', '保守料'])

    def test_a_line_under_a_closed_name_stays_apart(self):
        words = [glyph('利用料（第一）', 60.0, 100.0), glyph('86', 260.0, 100.0, 4.0), glyph('小学校', 60.0, 112.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')], ['利用料(第一)', '小学校'])

    def test_a_fully_bracketed_line_glues_to_the_name_without_the_declaration(self):
        words = [glyph('予備費', 60.0, 100.0), glyph('（災害復旧費）', 60.0, 112.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')], ['予備費(災害復旧費)'])

    def test_a_fully_bracketed_line_declared_a_subject_stays_apart(self):
        words = [glyph('予備費', 60.0, 100.0), glyph('（災害復旧費）', 60.0, 112.0)]
        with building({'quirks': {'bracketed_subjects': True}}):
            names = [item.name for item in items(group(words, subject=True), '説明')]
        self.assertEqual(names, ['予備費', '(災害復旧費)'])

    def test_a_fully_bracketed_line_in_the_explanation_column_joins_with_the_declaration(self):
        words = [glyph('職員費57人', 60.0, 100.0), glyph('(再任用短時間職員1人、産休・育休代替者3人含む)', 60.0, 112.0)]
        with building({'quirks': {'bracketed_subjects': True}}):
            names = [item.name for item in items(group(words), '説明')]
        self.assertEqual(names, ['職員費57人(再任用短時間職員1人、産休・育休代替者3人含む)'])


class HeaderRowTest(unittest.TestCase):
    def bottom(self, second: list[Word]) -> float:
        words = [Word('区分', 60.0, 62.0, 76.0, 70.0), Word('金額', 220.0, 62.0, 236.0, 70.0), *second, Word('1配当割交付金', 60.0, 102.0, 116.0, 110.0)]
        rules = [Rule(50.0, y, 300.0, y) for y in (60.0, 80.0, 100.0, 300.0)]
        return _header_bottom(Page(1, 400.0, 600.0, words, rules), (50.0, 300.0, 60.0, 300.0, [50.0, 200.0, 300.0]))

    def test_the_rest_of_a_name_from_the_page_before_is_no_header(self):
        self.assertEqual(self.bottom([Word('金', 220.0, 84.0, 228.0, 92.0)]), 80.0)

    def test_the_subject_printed_again_over_the_page_stays_out_of_the_body(self):
        self.assertEqual(self.bottom([Word('一般管理費', 60.0, 84.0, 100.0, 92.0)]), 100.0)

    def test_a_second_row_of_headings_stays_in_the_header(self):
        self.assertEqual(self.bottom([Word('継続費', 220.0, 84.0, 244.0, 92.0)]), 100.0)
        self.assertEqual(self.bottom([Word('予備費', 60.0, 84.0, 84.0, 92.0), Word('継続費', 220.0, 84.0, 244.0, 92.0)]), 100.0)


class PageTailTest(unittest.TestCase):
    def names(self, above: str, tail: str, following: str) -> list[list[str]]:
        pages = []
        for page, words in enumerate(([glyph(above, 60.0, 120.0)], [glyph(tail, 60.0, 92.0), glyph(following, 60.0, 112.0)]), 1):
            own = group([Glyph(w.text, w.x0, w.y0, w.x1, w.y1, page, 0.0) for w in words])
            pages.append((None, [own], {id(own): [Item(own, page, [[w]], None, w.text, 0) for w in own.bands[0].words]}))
        join_page_tails(pages)
        return [[item.name for item in found[id(ordered[0])]] for _, ordered, found in pages]

    def test_the_last_letter_printed_on_the_next_page_ends_the_name(self):
        self.assertEqual(self.names('社会福祉基金繰入', '金', '寄附金'), [['社会福祉基金繰入金'], ['寄附金']])

    def test_an_amount_printed_beside_the_last_letter_belongs_to_the_whole_name(self):
        first, second = (group([glyph(name, 60.0, y)]) for name, y in (('機器賃借', 120.0), ('料', 92.0)))
        above = Item(first, 1, [first.bands[0].words], '13', '電算共同システム機器賃借', 0)
        tail = Item(second, 2, [second.bands[0].words], None, '料', 0, amounts=[('備考', [glyph('8,125', 260.0, 92.0)])])
        pages = [(None, [first], {id(first): [above]}), (None, [second], {id(second): [tail]})]
        join_page_tails(pages)
        self.assertEqual([[(item.code, item.name) for item in found[id(ordered[0])]] for _, ordered, found in pages],
                         [[('13', '電算共同システム機器賃借料')], []])
        self.assertEqual(above.amounts, tail.amounts)

    def test_a_finished_name_takes_nothing_from_the_next_page(self):
        self.assertEqual(self.names('社会福祉基金繰入金', '金', '寄附金'), [['社会福祉基金繰入金'], ['金', '寄附金']])


class HeadCountLineTest(unittest.TestCase):
    def test_a_head_count_line_under_a_name_without_its_amount_stays_apart(self):
        words = [glyph('1', 60.0, 100.0), glyph('国民健康保険事業の運営に関する協議会経費', 72.0, 100.0),
                 glyph('年１回', 90.0, 112.0), glyph('委員数', 120.0, 112.0), glyph('２４人', 145.0, 112.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')],
                         ['国民健康保険事業の運営に関する協議会経費', '年1回委員数24人'])

    def test_a_head_count_line_holding_the_amount_keeps_the_amount_with_the_name_above(self):
        held = group([glyph('1', 60.0, 100.0), glyph('国民健康保険事業の運営に関する協議会経費', 72.0, 100.0)])
        previous = Item(held, 1, [[glyph('1', 60.0, 100.0), glyph('国民健康保険事業の運営に関する協議会経費', 72.0, 100.0)]],
                        '1', '国民健康保険事業の運営に関する協議会経費', 72.0)
        line = Item(held, 1, [[glyph('年１回', 90.0, 112.0), glyph('委員数', 120.0, 112.0), glyph('２４人', 145.0, 112.0)]],
                    None, '年1回委員数24人', 90.0, amounts=[('説明', [glyph('239', 260.0, 112.0, 4.0)])])
        depths = {id(previous): 1, id(line): 3}
        result = join_last_lines([previous, line], lambda item: depths[id(item)], lambda item: 1)
        self.assertEqual([item.name for item in result], ['国民健康保険事業の運営に関する協議会経費', '年1回委員数24人'])
        self.assertEqual([''.join(g.text for g in run) for _, run in result[0].amounts], ['239'])
        self.assertEqual(result[1].role, 'note')
        self.assertEqual(result[1].amounts, [])


class AmountOnTheSecondLineTest(unittest.TestCase):
    def names(self, code: str | None, first: str, priced: int) -> list[str]:
        words = [*([glyph(code, 60.0, 100.0)] if code else []), glyph(first, 72.0 if code else 60.0, 100.0),
                 glyph('費（課）', 72.0 if code else 60.0, 112.0), glyph('9,653', 260.0, 112.0, 4.0),
                 glyph('1', 72.0, 124.0), glyph('報酬', 84.0, 124.0), glyph('553', 260.0, 124.0, 4.0)]
        held = group(words)
        rows = [(code is not None, 60.0 - held.x0, index < priced) for index in range(10)]
        return [item.name for item in items(held, '説明', limit=290.0, priced=PricedRows(rows, 176.0))]

    def test_a_numbered_name_without_its_usual_amount_goes_on(self):
        self.assertEqual(self.names('4', '活用支援事業', 9), ['活用支援事業費(課)', '報酬'])

    def test_the_second_line_may_open_with_a_dot_inside_a_bracket(self):
        words = [glyph('12.', 60.0, 100.0, 5.0), glyph('報酬（スクール・サポート', 75.0, 100.0), glyph('・スタッフ）', 75.0, 112.0),
                 glyph('553', 260.0, 112.0, 4.0)]
        held = group(words)
        rows = [(True, 60.0 - held.x0, True)] * 10
        self.assertEqual([item.name for item in items(held, '説明', limit=290.0, priced=PricedRows(rows, 176.0))],
                         ['報酬(スクール・サポート・スタッフ)'])

    def test_a_numbered_heading_among_headings_keeps_the_next_row_apart(self):
        self.assertEqual(self.names('4', '活用支援事業', 5), ['活用支援事業', '費(課)', '報酬'])

    def test_a_numbered_name_may_take_three_lines(self):
        words = [glyph('1', 60.0, 100.0), glyph('都市計画道路3・4・', 72.0, 100.0), glyph('8号線整備に要する経', 72.0, 112.0),
                 glyph('費', 72.0, 124.0), glyph('9,653', 260.0, 124.0, 4.0),
                 glyph('2', 60.0, 136.0), glyph('公園費', 72.0, 136.0), glyph('100', 260.0, 136.0, 4.0)]
        held = group(words)
        rows = [(True, 60.0 - held.x0, True)] * 10
        self.assertEqual([item.name for item in items(held, '説明', limit=290.0, priced=PricedRows(rows, 176.0))],
                         ['都市計画道路3・4・8号線整備に要する経費', '公園費'])

    def test_a_numbered_heading_over_a_list_keeps_its_rows_apart(self):
        words = [glyph('01', 60.0, 100.0), glyph('加算事業', 72.0, 100.0), glyph('生活扶助', 72.0, 112.0), glyph('9,653', 260.0, 112.0, 4.0),
                 glyph('医療扶助', 72.0, 124.0), glyph('1,000', 260.0, 124.0, 4.0)]
        held = group(words)
        rows = [(True, 60.0 - held.x0, True)] * 10
        self.assertEqual([item.name for item in items(held, '説明', limit=290.0, priced=PricedRows(rows, 176.0))],
                         ['加算事業', '生活扶助', '医療扶助'])

    def test_a_name_that_fills_the_column_goes_on_over_a_list(self):
        words = [glyph('12', 60.0, 100.0), glyph('コンビニ収納代行業務委', 72.0, 100.0), glyph('託料', 72.0, 112.0), glyph('9,653', 260.0, 112.0, 4.0),
                 glyph('保守委託料', 72.0, 124.0), glyph('1,000', 260.0, 124.0, 4.0)]
        held = group(words)
        rows = [(True, 60.0 - held.x0, True)] * 10
        self.assertEqual([item.name for item in items(held, '説明', limit=290.0, priced=PricedRows(rows, 176.0))],
                         ['コンビニ収納代行業務委託料', '保守委託料'])

    def test_a_row_whose_amount_is_printed_alone_below_counts_as_priced(self):
        words = [glyph('1', 60.0, 100.0), glyph('災害復旧事業費', 72.0, 100.0), glyph('9,653', 260.0, 112.0, 4.0)]
        held = group(words)
        logical = SimpleNamespace(ocr=False)
        with patch('ingestion.generic.tree.column_groups', return_value=[held]):
            self.assertEqual([row[2] for row in priced_rows([logical])['説明'].rows], [True])

    def test_two_lines_of_a_name_may_stand_over_an_amount_printed_alone(self):
        words = [glyph('23', 60.0, 100.0), glyph('給付金（低所得世帯以外', 72.0, 100.0), glyph('の世帯分）事業費（課）', 72.0, 112.0),
                 glyph('9,653', 260.0, 124.0, 4.0), glyph('3', 72.0, 136.0), glyph('手当', 84.0, 136.0), glyph('100', 260.0, 136.0, 4.0)]
        held = group(words)
        rows = [(True, 60.0 - held.x0, True)] * 10
        found = items(held, '説明', limit=290.0, priced=PricedRows(rows, 176.0))
        self.assertEqual([(item.name, len(item.amounts)) for item in found], [('給付金(低所得世帯以外の世帯分)事業費(課)', 1), ('手当', 1)])

    def test_a_bracket_left_open_closes_on_the_last_line_of_the_page(self):
        words = [glyph('7', 60.0, 100.0), glyph('改修費（解消分', 72.0, 100.0), glyph('）', 72.0, 112.0), glyph('9,653', 260.0, 112.0, 4.0)]
        held = group(words)
        rows = [(True, 60.0 - held.x0, True)] * 10
        self.assertEqual([item.name for item in items(held, '説明', limit=290.0, priced=PricedRows(rows, 236.0))], ['改修費(解消分)'])

    def test_an_account_code_transfer_note_joins_its_two_lines(self):
        held = group([])
        source = Item(held, 1, [[glyph('02-01-02-10から', 60.0, 100.0)]], '02', '-01-02-10から', 0)
        destination = Item(held, 1, [[glyph('02-01-02-17へ', 60.0, 112.0)]], '02', '-01-02-17へ', 0,
                           amounts=[('備考', [glyph('325,610', 260.0, 112.0, 4.0)])])
        joined = join_transfer_tails([source, destination], None)
        self.assertEqual(len(joined), 1)
        self.assertIsNone(joined[0].code)
        self.assertEqual(joined[0].name, '02-01-02-10から02-01-02-17へ')
        self.assertEqual(len(joined[0].amounts), 1)

    def test_a_transfer_note_is_left_to_its_own_reading(self):
        words = [glyph('2', 60.0, 100.0), glyph('項1目10節', 72.0, 100.0), glyph('から流用', 72.0, 112.0), glyph('16,000', 260.0, 112.0, 4.0),
                 glyph('3', 60.0, 124.0), glyph('報酬', 72.0, 124.0), glyph('100', 260.0, 124.0, 4.0)]
        held = group(words)
        rows = [(True, 60.0 - held.x0, True)] * 10
        self.assertIn('から流用', [item.name for item in items(held, '説明', limit=290.0, priced=PricedRows(rows, 176.0))])

    def test_the_last_line_of_a_heading_does_not_take_the_row_below(self):
        words = [glyph('支援金等分）の納付に要する費用', 60.0, 100.0), glyph('一般被保険者支援金等分', 60.0, 112.0), glyph('9,653', 260.0, 112.0, 4.0)]
        held = group(words)
        rows = [(False, 60.0 - held.x0, True)] * 10
        self.assertEqual([item.name for item in items(held, '説明', limit=290.0, priced=PricedRows(rows, 176.0))],
                         ['支援金等分)の納付に要する費用', '一般被保険者支援金等分'])

    def test_a_funding_note_beside_the_amount_is_no_name(self):
        words = [glyph('10', 60.0, 100.0), glyph('会計年度任用職員の人件費', 72.0, 100.0), glyph('特財：国庫支出金', 80.0, 112.0),
                 glyph('220,985', 260.0, 112.0, 4.0)]
        held = group(words)
        rows = [(True, 60.0 - held.x0, True)] * 10
        self.assertEqual(items(held, '説明', limit=290.0, priced=PricedRows(rows, 176.0))[0].name, '会計年度任用職員の人件費')

    def test_a_complete_setsu_name_does_not_go_on(self):
        self.assertEqual(self.names('1', '報酬', 10), ['報酬', '費(課)', '報酬'])

    def test_a_department_below_a_numbered_name_belongs_to_it_across_an_underline(self):
        words = [glyph('4', 60.0, 100.0), glyph('子育て会議運営事業', 72.0, 100.0), glyph('（子育て課）', 72.0, 112.0), glyph('4,741', 260.0, 112.0, 4.0)]
        band = Band(50.0, 300.0, 1, ('説明',), [90.0, 109.0, 130.0], 90.0, 130.0, words=words, kind='label')
        held = Group([band], '説明', False)
        self.assertEqual([item.name for item in items(held, '説明', limit=290.0, priced=PricedRows([], 0.0))], ['子育て会議運営事業(子育て課)'])

    def test_an_unnumbered_name_goes_on_only_when_it_fills_the_column(self):
        self.assertEqual(self.names(None, 'スマートフォン活用支援事業', 9), ['スマートフォン活用支援事業費(課)', '報酬'])
        self.assertEqual(self.names(None, '活用支援事業', 9), ['活用支援事業', '費(課)', '報酬'])


    def test_an_amount_beside_the_calculation_belongs_to_the_name_above(self):
        for name in ('職員報酬', '職員報酬(短時間'):
            words = [glyph('1', 60.0, 100.0), glyph(name, 72.0, 100.0), glyph('223,200円×2人', 76.0, 112.0, 6.0),
                     glyph('5,357', 260.0, 112.0, 4.0)]
            held = group(words)
            found = items(held, '説明', limit=290.0, priced=PricedRows([(True, 60.0 - held.x0, True)] * 10, 176.0))
            self.assertEqual([(item.name, len(item.amounts)) for item in found], [(name, 1), ('223,200円×2人', 0)])


class SubjectNameTest(unittest.TestCase):
    def test_a_codeless_name_in_one_cell_is_one_subject_when_declared(self):
        words = [glyph('学校施設整備基金', 72.0, 92.0), glyph('繰入金', 72.0, 106.0)]
        self.assertEqual([item.name for item in subject_items(group(words, subject=True))], ['学校施設整備基金', '繰入金'])
        with building({'quirks': {'codeless_subject_wraps': True}}):
            self.assertEqual([item.name for item in subject_items(group(words, subject=True))], ['学校施設整備基金繰入金'])


class SubjectColumnsTest(unittest.TestCase):
    def names(self, kou: list[Glyph], moku: list[Glyph]) -> list[tuple[str | None, str]]:
        held = [Band(50.0, 90.0, 1, ('科目', '項'), [60.0, 160.0], 60.0, 160.0, words=kou, kind='label'),
                Band(90.0, 170.0, 1, ('科目', '目'), [60.0, 75.0, 160.0], 60.0, 160.0, words=moku, kind='label', left_rules=[(60.0, 160.0)])]
        return [(item.code, item.name) for item in subject_items(Group(held, '科目', True, 'bands', 2))]

    def test_a_wrapped_kou_printed_beside_its_first_moku_keeps_its_second_line(self):
        self.assertEqual(self.names([glyph('4', 52.0, 66.0, 6.0), glyph('特別支援学', 58.0, 66.0, 6.0), glyph('校費', 58.0, 80.0, 6.0)],
                                    [glyph('1', 92.0, 80.0, 6.0), glyph('学校管理費', 98.0, 80.0, 6.0)]),
                         [('4', '特別支援学校費'), ('1', '学校管理費')])

    def test_both_names_may_wrap_side_by_side(self):
        self.assertEqual(self.names([glyph('3', 52.0, 66.0, 6.0), glyph('土木施設災', 58.0, 66.0, 6.0), glyph('害復旧費', 58.0, 80.0, 6.0)],
                                    [glyph('1', 92.0, 78.0, 6.0), glyph('道路橋りょう災害', 98.0, 78.0, 6.0), glyph('復旧費', 98.0, 92.0, 6.0)]),
                         [('3', '土木施設災害復旧費'), ('1', '道路橋りょう災害復旧費')])

    def test_the_second_line_of_an_unnumbered_name_with_an_amount_continues_it(self):
        words = [glyph('退職被保険者等療', 60.0, 66.0), glyph('養給付費', 60.0, 78.0), glyph('退職被保険者等療', 60.0, 90.0), glyph('養費', 60.0, 102.0)]
        held = Group([Band(50.0, 170.0, 1, ('目',), [60.0, 160.0], 60.0, 160.0, words=words, kind='label')], '目', True, 'bands', 2)
        found = subject_items(held)
        self.assertEqual([item.name for item in join_codeless_tails(found, {id(found[0]), id(found[2])})],
                         ['退職被保険者等療養給付費', '退職被保険者等療養費'])


class NumberBetweenNameLinesTest(unittest.TestCase):
    def names(self, code_y: float) -> list[tuple[str | None, str]]:
        words = [glyph('1', 60.0, 100.0), glyph('都市計画費', 72.0, 100.0), glyph('保健衛生費', 72.0, 113.0), glyph('2', 60.0, code_y),
                 glyph('負担金', 72.0, 127.0)]
        return [(item.code, item.name) for item in join_heads_above_codes(items(group(words), '節'))]

    def test_the_line_above_a_number_printed_between_two_lines_opens_its_name(self):
        self.assertEqual(self.names(120.0), [('1', '都市計画費'), ('2', '保健衛生費負担金')])


class RuleThroughTextTest(unittest.TestCase):
    def names(self, rule: float) -> list[str]:
        words = [glyph('3公害健康被害', 60.0, 100.0), glyph('予防事業費', 68.0, 114.0)]
        band = Band(50.0, 300.0, 1, ('節',), [90.0, rule, 130.0], 90.0, 130.0, words=words, kind='label')
        return [item.name for item in items(Group([band], '節', False), '節')]

    def test_a_rule_through_a_line_does_not_part_the_name(self):
        self.assertEqual(self.names(117.0), ['公害健康被害予防事業費'])

    def test_a_rule_between_the_lines_parts_them(self):
        self.assertEqual(self.names(111.0), ['公害健康被害', '予防事業費'])


class PricedNameOverTheEdgeTest(unittest.TestCase):
    def names(self, first: str, second: str, x0: float = 72.0) -> list[str]:
        words = [glyph('1', 60.0, 100.0), glyph(first, 72.0, 100.0), glyph('9,653', 260.0, 100.0, 4.0), glyph(second, x0, 112.0),
                 glyph('2', 60.0, 124.0), glyph('旅費', 72.0, 124.0), glyph('100', 260.0, 124.0, 4.0)]
        priced = PricedRows([], 72.0 + 8 * 14)
        return [item.name for item in items(group(words), '説明', limit=290.0, priced=priced)]

    def test_a_line_under_a_priced_name_that_fills_the_column_continues_it(self):
        self.assertEqual(self.names('住民基本台帳システム保守委託', '料'), ['住民基本台帳システム保守委託料', '旅費'])

    def test_a_line_under_a_short_priced_name_stays_apart(self):
        self.assertEqual(self.names('消耗品購入', '管理用消耗品'), ['消耗品購入', '管理用消耗品', '旅費'])

    def test_a_calculation_or_a_dotted_line_under_a_full_name_stays_apart(self):
        self.assertEqual(self.names('住民基本台帳システム保守委託', '223,200円×2人')[0], '住民基本台帳システム保守委託')
        self.assertEqual(self.names('住民基本台帳システム保守委託', '・機器の点検')[0], '住民基本台帳システム保守委託')

    def test_a_bracket_or_a_head_count_under_a_full_name_stays_apart(self):
        self.assertEqual(self.names('住民基本台帳システム保守委託', '【市民課】')[0], '住民基本台帳システム保守委託')
        self.assertEqual(self.names('住民基本台帳システム保守委託', '職員数12人')[0], '住民基本台帳システム保守委託')

    def unnumbered(self, *rows: tuple[str, str]) -> list[str]:
        words = [glyph(name, 60.0, 100.0 + 12 * index) for index, (name, _) in enumerate(rows)]
        words += [glyph(amount, 260.0, 100.0 + 12 * index, 4.0) for index, (_, amount) in enumerate(rows) if amount]
        rows = [(False, 0.0, True)] * 6
        return [item.name for item in items(group(words), '説明', limit=290.0, priced=PricedRows(rows, 60.0 + 8 * 12))]

    def test_the_first_lines_of_the_next_priced_name_do_not_continue_the_one_above(self):
        self.assertEqual(self.unnumbered(('健幸チャレンジ事業委託料', '18,349'), ('データヘルス及び特定健康', ''), ('診査等計画策定委託料', '7,953'))[0],
                         '健幸チャレンジ事業委託料')
        self.assertEqual(self.unnumbered(('健幸チャレンジ事業委託料', '18,349'), ('データヘルス及び特定健康', ''),
                                         ('診査等実施計画策定支援委', ''), ('託料', '7,953'))[0], '健幸チャレンジ事業委託料')

    def beside_setsu(self, above: str, below: str, setsu: float) -> list[str]:
        words = [glyph(above, 72.0, 100.0), glyph('39,325', 260.0, 100.0, 4.0), glyph(below, 72.0, 112.0)]
        priced = PricedRows([], 72.0 + 8 * len(above))
        priced.beside[1].append(setsu)
        return [item.name for item in items(group(words), '説明', limit=290.0, priced=priced)]

    def test_the_first_name_beside_the_next_setsu_does_not_continue_a_whole_name(self):
        self.assertEqual(self.beside_setsu('地域拠点ブレーカー交換工事', '大学連携負担金', 112.0), ['地域拠点ブレーカー交換工事', '大学連携負担金'])
        self.assertEqual(self.beside_setsu('国民健康保険システム改修委託', '図書', 116.0), ['国民健康保険システム改修委託', '図書'])

    def test_the_rest_of_a_name_beside_the_next_setsu_continues_it(self):
        self.assertEqual(self.beside_setsu('振り仮名の通知書作成業務', '委託料', 112.0), ['振り仮名の通知書作成業務委託料'])
        self.assertEqual(self.beside_setsu('外国人児童・生徒日本語指導講師', '及び通訳謝礼', 112.0), ['外国人児童・生徒日本語指導講師及び通訳謝礼'])

    def test_a_line_set_out_over_the_width_does_not_continue_the_one_above(self):
        words = [glyph(sign, 72.0 + 20 * index, 100.0) for index, sign in enumerate('通信運搬費')] + [glyph('285', 260.0, 100.0, 4.0)]
        words += [glyph('手', 72.0, 112.0), glyph('数', 112.0, 112.0)]
        self.assertEqual([item.name for item in items(group(words), '説明', limit=290.0, priced=PricedRows([], 160.0))], ['通信運搬費', '手数'])


class ColumnEdgeTest(unittest.TestCase):
    def names(self, *rows: tuple[str, str], heading: str) -> list[str]:
        words = [glyph(heading, 52.0, 88.0), glyph('9,999', 260.0, 88.0, 4.0)]
        words += [glyph(name, 60.0, 100.0 + 12 * index) for index, (name, _) in enumerate(rows)]
        words += [glyph(amount, 260.0, 100.0 + 12 * index, 4.0) for index, (_, amount) in enumerate(rows) if amount]
        logical = SimpleNamespace(bands=[Band(50.0, 300.0, 1, ('説明',), [80.0, 300.0], 80.0, 300.0, words=words, kind='label')], ocr=False)
        priced = priced_rows([logical])['説明']
        return [item.name for item in items(group(words), '説明', limit=290.0, priced=priced)]

    def test_names_fill_the_width_shared_by_the_rows_that_start_with_them(self):
        rows = (('学校給食用物資購入委託', '10'), ('料', ''), ('市民会館舞台設備等保守', '20'), ('点検業務委託料', ''),
                ('証明書自動交付機等賃借', '30'), ('料', ''), ('消耗品', '40'))
        self.assertEqual(self.names(*rows, heading='あ' * 22)[1:], ['学校給食用物資購入委託料', '市民会館舞台設備等保守点検業務委託料', '証明書自動交付機等賃借料', '消耗品'])

    def test_a_line_without_amount_continues_a_short_name_where_every_row_is_priced(self):
        rows = [(f'第{index}消耗品', '10') for index in 'あいうえおかきくけこさしすせそたちつて']
        self.assertEqual(self.names(*rows, ('財政調整基金', '41'), ('積立金', ''), heading='あ' * 22)[-1], '財政調整基金積立金')
        self.assertEqual(self.names(*rows[:5], ('財政調整基金', '41'), ('庁舎の管理', ''), heading='あ' * 22)[-1], '庁舎の管理')


class NameUnderItsAmountTest(unittest.TestCase):
    def names(self, first: str, second: str) -> list[str]:
        words = [glyph(first, 60.0, 100.0), glyph('86', 285.0, 100.0, 4.0), glyph(second, 74.0, 112.0),
                 glyph('(2)その他', 60.0, 124.0), glyph('9', 285.0, 124.0, 4.0)]
        settings = {'marks': {'(1)': 1}, 'quirks': {'amount_first_wraps': 150}}
        return [item.name for item in items(group(words), '説明', settings=settings)]

    def test_a_line_under_a_name_that_reaches_the_edge_continues_it(self):
        self.assertEqual(self.names('(1)コミュニティ施設等の', '整備費等助成'), ['コミュニティ施設等の整備費等助成', 'その他'])

    def test_a_line_under_a_short_name_stays_apart(self):
        self.assertEqual(self.names('(1)道路の改修', '車道改修'), ['道路の改修', '車道改修', 'その他'])


class BareNumberTest(unittest.TestCase):
    def test_a_number_alone_with_an_amount_keeps_its_print(self):
        words = [glyph('委託料その', 60.0, 100.0), glyph('１', 60.0, 112.0), glyph('600', 260.0, 112.0, 4.0)]
        names = [item.name for item in items(group(words), '説明')]
        self.assertEqual(''.join(names), '委託料その1')


class WrapReachesEdgeTest(unittest.TestCase):
    def names(self, words, settings=None):
        settings = {'quirks': {'wrap_reaches_edge': True}, **(settings or {})}
        return [item.name for item in items(group(words), '説明', settings=settings, limit=300.0, edge=290.0)]

    def test_a_short_tail_under_a_line_that_reaches_the_edge_continues_it(self):
        words = [glyph('あ' * 29, 60.0, 100.0), glyph('託料', 60.0, 112.0)]
        self.assertEqual(self.names(words), ['あ' * 29 + '託料'])

    def test_an_amountless_line_under_a_short_line_stays_apart(self):
        words = [glyph('会議録調製業務委託料', 60.0, 100.0), glyph('議場等設備保守点検業務委託料', 60.0, 112.0)]
        self.assertEqual(self.names(words), ['会議録調製業務委託料', '議場等設備保守点検業務委託料'])

    def test_an_amountless_line_under_a_short_line_glues_without_the_quirk(self):
        words = [glyph('会議録調製業務委託料', 60.0, 100.0), glyph('議場等設備保守点検業務委託料', 60.0, 112.0)]
        self.assertEqual([item.name for item in items(group(words), '説明')],
                         ['会議録調製業務委託料議場等設備保守点検業務委託料'])

    def test_an_amount_kind_tail_under_a_line_that_reaches_the_edge_continues_the_name(self):
        words = [glyph('あ' * 30, 60.0, 100.0), glyph('事業', 74.0, 112.0), glyph('13,984', 260.0, 112.0, 4.0)]
        found = items(group(words), '説明', settings={'quirks': {'wrap_reaches_edge': True}},
                      limit=300.0, edge=290.0)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0].name, 'あ' * 30 + '事業')
        self.assertEqual([(header, normalize(text(run))) for header, run in found[0].amounts],
                         [('説明', '13,984')])


class TextEdgesTest(unittest.TestCase):
    def test_department_lines_do_not_set_the_name_edge(self):
        words = [glyph('あ' * 15, 611.0, 100.0), glyph('あ' * 15, 611.0, 112.0), glyph('あ' * 15, 611.0, 124.0),
                 glyph('【生活部保険給付課】', 701.0, 136.0), glyph('【生活部保険給付課】', 701.0, 148.0),
                 glyph('【生活部保険給付課】', 701.0, 160.0), glyph('【生活部保険給付課】', 701.0, 172.0),
                 glyph('【生活部保険給付課】', 701.0, 184.0)]
        band = Band(540.0, 810.0, 1, ('説明',), [100.0, 200.0], 90.0, 200.0, words=words, kind='label')
        self.assertEqual(text_edges([Logical([1], [band], None, [])]), {'説明': 731.0})


if __name__ == '__main__':
    unittest.main()
