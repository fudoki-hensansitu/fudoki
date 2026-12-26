import unittest

from ingestion.generic.detail_groups_test import details, note, subject

SETTINGS = {'amount_brackets': True, 'bare_amounts': True, 'wrap': 'amount_on_last_line', 'hang_chars': 1}


def coded(code: str, department: str, y: float, x: float = 240):
    return [*note(code, y, x=x), *note(department, y, x=340)]


def read(*pages, quirks: dict) -> list[tuple]:
    nodes = details(pages, 'position', SETTINGS | {'quirks': quirks})
    return [(node['depth'], node['code_text'], node['name_text'], node['department_text']) for node in nodes]


class CodedDepartmentLineTest(unittest.TestCase):
    QUIRKS = {'coded_department_line': True, 'amount_first_wraps': {'full_line': 8}}

    def test_the_line_above_a_project_gives_its_code_and_department_not_its_name(self):
        self.assertEqual(read([
            *subject('1', '民生費', 110, '9,608'),
            *note('0118300', 110), *note('〇地域共生推進課', 110, x=330), *note('民生委員等に要する経費', 122, '9,000'),
            *note('01', 134, x=254), *note('報酬', 134, '9,000', 276),
            *coded('0118500', '生活福祉課', 146), *note('行旅死亡人等取扱に要する経費', 158, '608')], quirks=self.QUIRKS), [
                (1, '0118300', '民生委員等に要する経費', '地域共生推進課'), (2, '01', '報酬', None),
                (1, '0118500', '行旅死亡人等取扱に要する経費', '生活福祉課')])

    def test_the_line_at_the_foot_of_a_page_belongs_to_the_first_name_of_the_next(self):
        self.assertEqual(read(
            [*subject('1', '民生費', 110, '900'), *coded('0118300', '職員課', 110), *note('職員人件費その他', 122, '500'),
             *coded('0118400', '学務課', 134)],
            [*note('学校関係経費', 110, '400')], quirks=self.QUIRKS), [
                (1, '0118300', '職員人件費その他', '職員課'), (1, '0118400', '学校関係経費', '学務課')])

    def test_a_line_alone_on_its_page_belongs_to_the_first_name_of_the_next(self):
        self.assertEqual(read(
            [*subject('1', '民生費', 110, '400'), *coded('0118400', '学務課', 110)],
            [*note('学校関係経費', 110, '400')], quirks=self.QUIRKS), [(1, '0118400', '学校関係経費', '学務課')])

    def test_the_tail_of_a_full_name_stays_with_the_name_above(self):
        self.assertEqual(read([
            *subject('1', '民生費', 110, '900'), *note('検査費用助成事業に要する経', 110, '500'), *note('費', 119),
            *coded('0120250', '障害福祉課', 131), *note('障害福祉課関係経費', 143, '400')], quirks=self.QUIRKS), [
                (1, None, '検査費用助成事業に要する経費', None), (1, '0120250', '障害福祉課関係経費', '障害福祉課')])

    def test_a_full_name_whose_amount_is_printed_lower_does_not_continue_the_name_above(self):
        self.assertEqual([name for _, _, name, _ in read([
            *subject('1', '民生費', 110, '757'), *note('機器設定変更作業業務委託料', 110, '427'), *note('配線設定変更作業委託料', 122),
            *note('', 131, '330')[1:]], quirks=self.QUIRKS)], ['機器設定変更作業業務委託料', '配線設定変更作業委託料'])


class TrailingHeadCountsTest(unittest.TestCase):
    def test_the_staff_numbers_on_each_wrapped_line_are_not_part_of_the_name(self):
        self.assertEqual([name for _, _, name, _ in read([
            *subject('1', '民生費', 110, '900'), *note('02 一般職給', 110, '300'),
            *note('・一般職 23人', 122), *note('・再任用 1人', 134)],
            quirks={'trailing_head_counts': True})], ['一般職給・一般職・再任用'])

    def test_the_staff_numbers_printed_after_a_name_are_not_part_of_it(self):
        self.assertEqual([name for _, _, name, _ in read([
            *subject('1', '民生費', 110, '900'), *note('職員人件費', 110, '300'), *note('52人(1人)※', 110, x=300),
            *note('街路事業費(補助)', 122, '300'), *note('1,234人', 122, x=340), *note('障害者3人乗り車両費', 134, '300')],
            quirks={'trailing_head_counts': True})], ['職員人件費', '街路事業費(補助)', '障害者3人乗り車両費'])

    def test_a_head_count_on_its_own_line_is_not_part_of_the_name(self):
        self.assertEqual([name for _, _, name, _ in read([
            *subject('1', '民生費', 110, '900'), *note('職員人件費', 110),
            *note('52人', 122, '300')],
            quirks={'trailing_head_counts': True})], ['職員人件費'])

    def test_the_staff_numbers_on_each_stacked_line_are_not_part_of_the_name(self):
        self.assertEqual([name for _, _, name, _ in read([
            *subject('1', '民生費', 110, '900'), *note('審議会委員 10人', 110),
            *note('評価員 4人', 122), *note('職員給与費 3人', 134, '300')],
            quirks={'trailing_head_counts': True})], ['審議会委員評価員職員給与費'])


if __name__ == '__main__':
    unittest.main()
