import unittest

from ingestion.generic import tree
from ingestion.generic.layout import logical_pages
from ingestion.generic.observe import Page, Rule, Word


def page(number: int, words: list[Word]) -> Page:
    rules = [Rule(x, 50, x, 400) for x in (10, 100, 200, 300)] + [Rule(10, y, 300, y) for y in (50, 100, 400)]
    head = [Word('款項目', 20, 55, 47, 64), Word('節', 120, 55, 129, 64), Word('支出済額', 220, 55, 256, 64)]
    return Page(number, 320, 500, head + words, rules)


def built(tail: float):
    first = page(1, [Word('1', 20, 110, 24.5, 119), Word('総務費', 30, 121, 57, 130), Word('178,000', 260, 121, 295, 130),
                     Word('13使用料及', 110, 380, 155, 389), Word('178,000', 260, 380, 295, 389)])
    second = page(2, [Word('び賃借料', tail, 121, tail + 36, 130), Word('15原材料費', 110, 150, 155, 159), Word('20,000', 265, 150, 295, 159)])
    layout = {'節': {'quirks': {'name_tails_over_pages': True}}}
    return tree.build(logical_pages([first, second]), pattern='bands', detail='indent', layout=layout)


class NameTailsOverPagesTest(unittest.TestCase):
    def names(self, tail: float) -> list[str]:
        return [node['name_text'] for node in built(tail).nodes if node['axis_header'] == '節']

    def test_a_tail_under_the_name_or_one_character_in_continues_the_name_of_the_last_page(self):
        self.assertEqual(self.names(119), ['使用料及び賃借料', '原材料費'])
        self.assertEqual(self.names(128), ['使用料及び賃借料', '原材料費'])

    def test_a_line_set_further_in_is_not_a_tail(self):
        self.assertEqual(self.names(150)[0], '使用料及')

    def test_a_tail_leaves_the_place_and_the_amounts_of_the_last_page_as_they_are(self):
        result = built(119)
        keys = {node['node_key']: node for node in result.nodes}
        self.assertEqual([(keys[a['node_key']]['name_text'], a['amount_text']) for a in result.amounts],
                         [('総務費', '178,000'), ('使用料及び賃借料', '178,000'), ('原材料費', '20,000')])
        cut = next(node for node in result.nodes if node['name_text'] == '使用料及び賃借料')
        self.assertEqual((cut['physical_page'], cut['y0'], cut['y1']), (1, 380, 389))


if __name__ == '__main__':
    unittest.main()
