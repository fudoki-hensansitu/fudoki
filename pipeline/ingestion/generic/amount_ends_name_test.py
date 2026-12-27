import unittest

from ingestion.generic.layout import Band, Glyph
from ingestion.generic.scan import read_ink
from ingestion.generic.tree import Group, _split_code, entries_of, items


def glyph(text: str, x0: float, y0: float, height: float = 8.0) -> Glyph:
    return Glyph(text, x0, y0, x0 + height * len(text), y0 + height, 1, 0.0)


class CenturyTest(unittest.TestCase):
    def test_a_number_glued_to_a_century_is_part_of_the_name(self):
        self.assertEqual(_split_code('21世紀林業創造の森使用料'), (None, '21世紀林業創造の森使用料'))

    def test_a_number_set_apart_by_a_stop_is_a_code(self):
        self.assertEqual(_split_code('1.世紀の森使用料'), ('1', '世紀の森使用料'))
        self.assertEqual(_split_code('(2)世紀の森使用料'), ('2', '世紀の森使用料'))


class DaiCodeTest(unittest.TestCase):
    def test_a_dai_kan_kou_moku_setsu_prefix_is_a_code(self):
        self.assertEqual(_split_code('第1款資本的支出'), ('1', '資本的支出'))
        self.assertEqual(_split_code('第1項建設改良費'), ('1', '建設改良費'))
        self.assertEqual(_split_code('第2項企業債償還金'), ('2', '企業債償還金'))
        self.assertEqual(_split_code('第1目給水収益'), ('1', '給水収益'))
        self.assertEqual(_split_code('第1節水道使用料'), ('1', '水道使用料'))

    def test_a_dai_prefix_without_a_subject_name_stays_in_the_name(self):
        self.assertEqual(_split_code('第3子以降副食費無償化事業費'), (None, '第3子以降副食費無償化事業費'))
        self.assertEqual(_split_code('第1号被保険者保険料還付金'), (None, '第1号被保険者保険料還付金'))
        self.assertEqual(_split_code('第1款から第2款へ流用'), (None, '第1款から第2款へ流用'))
        self.assertEqual(_split_code('第1款'), (None, '第1款'))
        self.assertEqual(_split_code('第1項目の整理'), (None, '第1項目の整理'))
        self.assertEqual(_split_code('第1款の執行'), (None, '第1款の執行'))
        self.assertEqual(_split_code('第2項の見直し'), (None, '第2項の見直し'))
        self.assertEqual(_split_code('第1款に係る経費'), (None, '第1款に係る経費'))
        self.assertEqual(_split_code('第1款及び第2款'), (None, '第1款及び第2款'))
        self.assertEqual(_split_code('第1款又は第2款'), (None, '第1款又は第2款'))
        self.assertEqual(_split_code('第1款若しくは第2款'), (None, '第1款若しくは第2款'))
        self.assertEqual(_split_code('第1款並びに第2款'), (None, '第1款並びに第2款'))
        self.assertEqual(_split_code('第1款ないし第2款'), (None, '第1款ないし第2款'))
        self.assertEqual(_split_code('第1款乃至第2款'), (None, '第1款乃至第2款'))
        self.assertEqual(_split_code('第1款または第2款'), (None, '第1款または第2款'))
        self.assertEqual(_split_code('第1款あるいは第2款'), (None, '第1款あるいは第2款'))
        self.assertEqual(_split_code('第1款或いは第2款'), (None, '第1款或いは第2款'))
        self.assertEqual(_split_code('第1款もしくは第2款'), (None, '第1款もしくは第2款'))

    def test_a_dai_prefix_set_apart_from_its_name_is_a_code(self):
        self.assertEqual(_split_code('第1款資本的支出', [glyph('第1款', 0, 0), glyph('資本的支出', 30, 0)]), ('1', '資本的支出'))
        self.assertEqual(_split_code('第1項建設改良費', [glyph('第1項', 0, 0), glyph('建設改良費', 30, 0)]), ('1', '建設改良費'))

    def test_a_dai_phrase_without_a_gap_stays_in_the_name(self):
        self.assertEqual(_split_code('第1款に係る経費', [glyph('第1款', 0, 0), glyph('に係る経費', 25, 0)]), (None, '第1款に係る経費'))
        self.assertEqual(_split_code('第1款及び第2款', [glyph('第1款及び第2款', 0, 0)]), (None, '第1款及び第2款'))

    def test_a_dai_prefix_in_a_note_column_is_not_a_code(self):
        self.assertEqual(_split_code('第1款資本的支出', dai=False), (None, '第1款資本的支出'))
        self.assertEqual(_split_code('第3款 国民健康保険事業費納付金', dai=False), (None, '第3款 国民健康保険事業費納付金'))
        self.assertEqual(_split_code('補充した科目及び金額第2款 保険給付費', dai=False), (None, '補充した科目及び金額第2款 保険給付費'))

    def test_notes_in_a_non_subject_group_keep_their_full_text(self):
        band = Band(400.0, 560.0, 1, ('備考',), [90.0, 130.0], 90.0, 130.0,
                    words=[glyph('第3款', 402.0, 100.0), glyph('国民健康保険事業費納付金', 430.0, 100.0)], kind='label')
        group = Group([band], '備考', False)
        found = [(code, name) for _, _, code, name in entries_of(group)]
        self.assertEqual(found, [(None, '第3款国民健康保険事業費納付金')])


class AmountEndsNameTest(unittest.TestCase):
    def group(self, words: list[Glyph]) -> Group:
        band = Band(50.0, 170.0, 1, ('節', '区分'), [90.0, 130.0], 90.0, 130.0, words=words, kind='label')
        return Group([band], '節', False)

    def test_a_cell_of_one_code_does_not_join_a_line_after_the_amount_that_ended_the_name(self):
        words = [glyph('1', 52.0, 100.0, 4.0), glyph('収入金', 60.0, 100.0), glyph('滞納分', 60.0, 110.0)]
        column = [glyph('1,000', 180.0, 100.0, 4.0)]
        settings = {'quirks': {'amount_ends_name': True}}
        names = [item.name for item in items(self.group(words), '節', settings=settings, column_amounts=column)]
        self.assertEqual(names, ['収入金', '滞納分'])


class ReadInkTest(unittest.TestCase):
    def observation(self, ink: list[float]) -> dict:
        return {'pages': [{'page_number': 9, 'unread_ink': [ink]}]}

    def test_ink_inside_a_declared_amount_box_is_read(self):
        readings = [{'page': 9, 'boxes': [[340.0, 88.0, 414.0, 102.0]]}]
        self.assertEqual(read_ink(self.observation([343.0, 89.0, 350.0, 100.0]), readings)['pages'][0]['unread_ink'], [])

    def test_ink_reaching_past_a_declared_amount_box_stays_unread(self):
        readings = [{'page': 9, 'boxes': [[340.0, 88.0, 414.0, 102.0]]}]
        ink = [400.0, 89.0, 425.0, 100.0]
        self.assertEqual(read_ink(self.observation(ink), readings)['pages'][0]['unread_ink'], [ink])


if __name__ == '__main__':
    unittest.main()
