import unittest

from ingestion.generic.layout import Band, Glyph
from ingestion.generic.tree import Group, Item, join_last_lines


def glyph(text: str, x: float = 0.0) -> Glyph:
    return Glyph(text, x, 700.0, x + 10.0 * len(text), 710.0, 215, 0)


def item(name: str, indent: float, amount: str | None = None) -> Item:
    group = Group([Band(250.0, 550.0, 215, ('備考',), [], 100.0, 900.0)], '備考', False)
    amounts = [('備考', [glyph(amount, 500.0)])] if amount is not None else []
    return Item(group, 215, [[glyph(name, indent)]], None, name, indent, amounts=amounts)


def depth_of(entry: Item) -> int:
    return {754.4: 1, 774.0: 2, 784.3: 3}[entry.indent]


def amount_depth(entry: Item) -> int:
    return 2


class JoinLastLinesTest(unittest.TestCase):
    def test_a_bare_group_line_keeps_two_priced_children(self):
        bare = item('街路事業費', 774.0)
        first = item('街路事業費（補助）', 784.3, '301,877,492')
        second = item('街路事業費（単独）', 784.3, '73,199,800')
        kept = join_last_lines([bare, first, second], depth_of, amount_depth)
        self.assertEqual(kept, [bare, first, second])
        self.assertEqual(bare.amounts, [])
        self.assertEqual(first.name, '街路事業費（補助）')

    def test_a_bare_name_line_still_takes_its_amount_from_the_next_line(self):
        bare = item('街路事業費', 774.0)
        priced = item('街路事業費', 784.3, '375,077,292')
        following = item('○県営事業負担金', 754.4, '2,377,000')
        kept = join_last_lines([bare, priced, following], depth_of, amount_depth)
        self.assertEqual(kept, [bare, following])
        self.assertEqual(bare.name, '街路事業費街路事業費')
        self.assertEqual([text for _, runs in bare.amounts for text in [runs[0].text]], ['375,077,292'])

    def test_a_name_cut_mid_word_still_joins_the_next_line(self):
        bare = item('重度障がい児(者)医', 774.0)
        first = item('療対策費', 784.3, '1,000')
        second = item('ひとり親家庭等医療対策費', 784.3, '2,000')
        kept = join_last_lines([bare, first, second], depth_of, amount_depth)
        self.assertEqual(kept, [bare, second])
        self.assertEqual(bare.name, '重度障がい児(者)医療対策費')


if __name__ == '__main__':
    unittest.main()
