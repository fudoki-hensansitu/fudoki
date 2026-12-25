import unittest

from ingestion.generic.layout import Band, Glyph, normalize, text
from ingestion.generic.patterns import building
from ingestion.generic.tree import Group, items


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


if __name__ == '__main__':
    unittest.main()
