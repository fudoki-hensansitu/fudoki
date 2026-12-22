import unittest

from ingestion.lib.text_checks import chars_of, conserve


def node(name, box, code=None, department=None, page=1):
    return {'node_key': name, 'code_text': code, 'name_text': name, 'department_text': department,
            'physical_page': page, 'x0': box[0], 'y0': box[1], 'x1': box[2], 'y1': box[3]}


def amount(text, box, page=1):
    return {'amount_text': text, 'physical_page': page, 'x0': box[0], 'y0': box[1], 'x1': box[2], 'y1': box[3]}


def printed(*words, page=1):
    return [char for box, text in words for char in chars_of(page, box, text)]


SIZES = {1: (600., 800.), 2: (600., 800.)}


class TextConservationTests(unittest.TestCase):
    def test_names_and_amounts_as_printed_leave_nothing(self):
        chars = printed(((50, 100, 90, 110), '01'), ((100, 100, 160, 110), '災害救助費'), ((300, 100, 360, 110), '1,000'))
        result = conserve(chars, [node('災害救助費', (50, 100, 160, 110), code='01')],
                          [amount('1,000', (300, 100, 360, 110))], page_sizes=SIZES)
        self.assertEqual((result['totals']['dropped'], result['totals']['invented']), (0, 0))

    def test_department_added_to_the_name_is_invented_and_its_column_dropped(self):
        chars = printed(((100, 100, 160, 110), '災害救助費'), ((200, 100, 230, 110), '職員課'))
        result = conserve(chars, [node('災害救助費【職員課】', (100, 100, 160, 110))], [], page_sizes=SIZES)
        self.assertEqual((result['totals']['dropped'], result['totals']['invented']), (3, 5))

    def test_department_in_its_own_field_is_printed(self):
        chars = printed(((100, 100, 160, 110), '災害救助費'), ((200, 100, 230, 110), '職員課'))
        result = conserve(chars, [node('災害救助費', (100, 100, 160, 110), department='職員課')], [], page_sizes=SIZES)
        self.assertEqual((result['totals']['dropped'], result['totals']['invented']), (0, 0))

    def test_second_line_of_a_wrapped_name_left_out_is_dropped(self):
        chars = printed(((100, 100, 200, 110), '地域支援事業繰出金（介護予防・日常生活支'), ((100, 112, 140, 122), '援総合事業）'))
        result = conserve(chars, [node('地域支援事業繰出金（介護予防・日常生活支', (100, 100, 200, 110))], [],
                          page_sizes=SIZES)
        self.assertEqual(result['totals']['dropped'], 5)

    def test_agreed_kind_is_counted_apart_and_other_kinds_are_dropped(self):
        chars = printed(((100, 100, 160, 110), '道路費'), ((400, 100, 460, 110), '国庫支出金'), ((480, 100, 520, 110), '事業概要'))
        regions = [{'kind': '財源内訳', 'page': 1, 'bbox': [395, 95, 465, 115]},
                   {'kind': '経費内訳', 'page': 1, 'bbox': [475, 95, 525, 115]}]
        result = conserve(chars, [node('道路費', (100, 100, 160, 110))], [], page_sizes=SIZES, regions=regions)
        self.assertEqual(result['totals']['by_kind'], {'財源内訳': 5})
        self.assertEqual(result['totals']['dropped'], 4)

    def test_headings_above_the_first_row_and_reprinted_parents_are_not_dropped(self):
        chars = printed(((100, 90, 160, 98), '款'), ((300, 90, 360, 98), '本年度予算額'), ((100, 100, 160, 110), '総務費'),
                        ((300, 100, 360, 110), '500'))
        chars += printed(((100, 90, 160, 98), '総務費'), ((100, 100, 160, 110), '総務管理費'), ((300, 100, 360, 110), '500'), page=2)
        nodes = [node('総務費', (100, 100, 160, 110)), node('総務管理費', (100, 100, 160, 110), page=2)]
        amounts = [amount('500', (300, 100, 360, 110)), amount('500', (300, 100, 360, 110), page=2)]
        result = conserve(chars, nodes, amounts, page_sizes=SIZES)
        self.assertEqual(result['totals']['dropped'], 0)

    def test_a_dropped_department_row_is_dropped_and_a_reprinted_subject_is_not(self):
        chars = printed(((100, 100, 160, 110), '1055一般管理'), ((100, 112, 110, 122), '費'), ((100, 140, 200, 150), 'シティプロモーション課'),
                        ((100, 160, 160, 170), '広報費'), ((300, 160, 360, 170), '900'))
        chars += printed(((100, 60, 160, 70), '一般管理費'), page=2)
        nodes = [{**node('広報費', (100, 160, 160, 170)), 'level_header': '目'},
                 {**node('一般管理費', (100, 60, 160, 70), page=2), 'level_header': '目'}]
        result = conserve(chars, nodes, [amount('900', (300, 160, 360, 170))], page_sizes=SIZES)
        self.assertEqual(result['totals']['dropped'], len('シティプロモーション課'))

    def test_declared_name_correction_matches_the_printed_form(self):
        chars = printed(((100, 100, 160, 110), '総務管理賞'))
        result = conserve(chars, [node('総務管理費', (100, 100, 160, 110))], [], page_sizes=SIZES,
                          corrections=[{'page': 1, 'observed_name': '総務管理賞', 'corrected_name': '総務管理費'}])
        self.assertEqual((result['totals']['dropped'], result['totals']['invented']), (0, 0))

    def test_halfwidth_kana_with_voiced_marks_match_the_composed_name(self):
        chars = printed(((100, 100, 160, 110), 'ｶﾞｷﾞｸﾞ'))
        result = conserve(chars, [node('ガギグ', (100, 100, 160, 110))], [], page_sizes=SIZES)
        self.assertEqual((result['totals']['dropped'], result['totals']['invented']), (0, 0))


if __name__ == '__main__':
    unittest.main()
