import unittest

from ingestion.generic import tree
from ingestion.generic.layout import logical_pages
from ingestion.generic.observe import Page, Rule, Word


def page(number: int, words: list[Word]) -> Page:
    rules = [Rule(x, 50, x, 400) for x in (10, 60, 110, 160, 230, 450)] + [Rule(10, y, 450, y) for y in (50, 100, 400)]
    head = [Word('款', 30, 55, 39, 64), Word('項', 80, 55, 89, 64), Word('目', 130, 55, 139, 64),
            Word('支出済額', 175, 55, 211, 64), Word('備考', 330, 55, 348, 64)]
    return Page(number, 460, 500, head + words, rules)


def note(text: str, y: float, amount: str | None = None, x: float = 240) -> list[Word]:
    return [Word(text, x, y, x + 9 * len(text), y + 9)] + ([Word(amount, 410, y, 445, y + 9)] if amount else [])


def subject(code: str, name: str, y: float, amount: str) -> list[Word]:
    return [Word(code, 14, y, 18.5, y + 9), Word(name, 22, y, 22 + 9 * len(name), y + 9), Word(amount, 190, y, 225, y + 9)]


def details(pages: tuple[list[Word], ...], detail: str, settings: dict) -> list[dict]:
    result = tree.build(logical_pages([page(i + 1, words) for i, words in enumerate(pages)]),
                        pattern='bands', detail=detail, layout={'備考': settings})
    return [node for node in result.nodes if node['axis_header'] == '備考']


def built(*pages: list[Word]) -> list[tuple[str, str | None]]:
    nodes = details(pages, 'indent', {'indent_chars': 1, 'quirks': {'department_above': True}})
    return [(node['name_text'], node['department_text']) for node in nodes]


class DepartmentGroupsTest(unittest.TestCase):
    def test_a_department_above_heads_every_project_until_the_next_group(self):
        self.assertEqual(built([
            *subject('1', '総務費', 110, '6,000'),
            *note('(子ども政策課)', 110), *note('◎児童福祉事業費', 122, '1,000'), *note('◎子育て支援事業費', 134, '2,000'),
            *note('(保育課)', 146), *note('◎児童福祉事業費', 158, '300')]),
            [('児童福祉事業費', '子ども政策課'), ('子育て支援事業費', '子ども政策課'), ('児童福祉事業費', '保育課')])

    def test_a_department_at_the_foot_of_a_page_heads_the_next_page(self):
        self.assertEqual(built(
            [*subject('1', '総務費', 110, '300'), *note('(総務課)', 110), *note('◎庁舎管理費', 122, '1,000'),
             *note('・光熱水費', 134, '1,000', 258), *note('(契約課)', 146)],
            [*note('◎契約事務費', 110, '2,000')]),
            [('庁舎管理費', '総務課'), ('・光熱水費', None), ('契約事務費', '契約課')])

    def test_a_department_right_under_a_project_without_details_heads_the_next_page(self):
        self.assertEqual(built(
            [*subject('1', '総務費', 110, '300'), *note('(総務課)', 110), *note('◎庁舎管理費', 122, '1,000'), *note('(契約課)', 134)],
            [*note('◎契約事務費', 110, '2,000')]),
            [('庁舎管理費', '総務課'), ('契約事務費', '契約課')])

    def test_a_department_below_a_blank_line_is_not_part_of_the_name_above(self):
        self.assertEqual(built(
            [*subject('1', '総務費', 110, '300'), *note('(総務課)', 110), *note('◎庁舎管理費', 122, '1,000'),
             *note('・光熱水費', 134, '1,000'), *note('(契約課)', 170)],
            [*note('◎契約事務費', 110, '2,000')]),
            [('庁舎管理費', '総務課'), ('・光熱水費', '総務課'), ('契約事務費', '契約課')])

    def test_a_department_below_a_note_heads_the_next_page(self):
        layout = {'indent_chars': 1, 'note_kinds': {'(': '内訳'}, 'quirks': {'department_above': True}}
        nodes = details((
            [*subject('1', '総務費', 110, '300'), *note('(総務課)', 110), *note('◎庁舎管理費', 122, '1,000'),
             *note('(工事1件', 134, '1,000', 258), *note('(契約課)', 170)],
            [*note('◎契約事務費', 110, '2,000')]), 'indent', layout)
        self.assertEqual([(node['name_text'], node['department_text']) for node in nodes],
                         [('庁舎管理費', '総務課'), ('契約事務費', '契約課')])

    def test_a_department_at_the_foot_of_a_page_heads_the_next_page_even_when_a_subject_starts_there(self):
        self.assertEqual(built(
            [*subject('1', '総務費', 110, '300'), *note('◎庁舎管理費', 122, '1,000'), *note('(契約課)', 134)],
            [*subject('2', '民生費', 110, '2,000'), *note('◎職員給与費', 110, '2,000')]),
            [('庁舎管理費', None), ('職員給与費', '契約課')])

    def test_a_department_does_not_reach_the_next_subject(self):
        self.assertEqual(built([
            *subject('1', '総務費', 110, '1,000'), *note('(総務課)', 110), *note('◎庁舎管理費', 122, '1,000'),
            *subject('2', '民生費', 146, '2,000'), *note('◎職員給与費', 146, '2,000')]),
            [('庁舎管理費', '総務課'), ('職員給与費', None)])


class NumberedParenItemsTest(unittest.TestCase):
    def test_a_numbered_heading_left_open_takes_the_line_that_closes_it(self):
        settings = {'amount_brackets': True, 'wrap': 'amount_on_last_line', 'hang_chars': 1, 'note_kinds': {'(': '内訳'},
                    'quirks': {'numbered_paren_items': True}}
        nodes = details(([
            *subject('1', '総務費', 110, '3,000'), *note('1', 110), *note('統計調査に要する経費', 110, '3,000', 254),
            *note('(1)基本調査費(総務課)', 122, '1,000', 254), *note('10', 134, None, 268), *note('需用費', 134, '1,000', 290),
            *note('(2)土地統計調査費(総務', 146, None, 254), *note('課)', 158, '2,000', 250),
            *note('1', 170, None, 272), *note('報酬', 170, '2,000', 290)],), 'position', settings)
        self.assertEqual([(node['depth'], node['code_text'], node['name_text']) for node in nodes],
                         [(1, '1', '統計調査に要する経費'), (2, '1', '基本調査費(総務課)'), (3, '10', '需用費'),
                          (2, '2', '土地統計調査費(総務課)'), (3, '1', '報酬')])


if __name__ == '__main__':
    unittest.main()
