import unittest

from ingestion.lib.ocr_lookalikes import read_as_printed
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

    def test_a_misread_character_put_right_across_a_wrap_leaves_nothing(self):
        chars = printed(((100, 100, 200, 110), '地域包括支援センタ'), ((100, 112, 140, 122), '一運営'))
        result = conserve(chars, [node('地域包括支援センター運営', (100, 100, 200, 122))], [], page_sizes=SIZES,
                          respell=lambda page, text: read_as_printed(text))
        self.assertEqual((result['totals']['dropped'], result['totals']['invented']), (0, 0))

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

    def test_two_corrections_to_the_same_name_are_told_apart_by_height(self):
        chars = printed(((80, 100, 95, 110), '1'), ((100, 100, 160, 110), '建設事業'),
                        ((80, 200, 95, 210), '1'), ((100, 200, 180, 210), '建設排水事業'))
        nodes = [node('建設改良費', (80, 100, 160, 110), code='1'),
                 node('建設改良費', (80, 200, 180, 210), code='1')]
        corrections = [{'page': 1, 'code': '1', 'observed_name': '建設事業', 'corrected_name': '建設改良費', 'y': 100},
                       {'page': 1, 'code': '1', 'observed_name': '建設排水事業', 'corrected_name': '建設改良費', 'y': 200}]
        result = conserve(chars, nodes, [], page_sizes=SIZES, corrections=corrections)
        self.assertEqual((result['totals']['dropped'], result['totals']['invented']), (0, 0))

    def test_two_corrections_with_the_same_name_are_told_apart_by_y(self):
        chars = printed(((60.0, 268.4, 67.0, 274.6), '1'),
                        ((67.9, 268.4, 105.2, 274.6), '原子力災害'),
                        ((73.8, 279.0, 100.0, 285.2), '復旧費'),
                        ((66.0, 275.8, 73.0, 282.0), '1'),
                        ((73.8, 275.8, 125.0, 282.0), '原子力災害'),
                        ((73.8, 293.9, 100.0, 300.1), '復旧費'))
        nodes = [node('原子力災害復旧費', (67.9, 268.4, 105.2, 274.6), code='1'),
                 node('原子力災害復旧費', (73.8, 275.8, 150.0, 297.0), code='1')]
        corrections = [{'page': 1, 'observed_name': '復旧費原子力災害復旧費',
                        'corrected_name': '原子力災害復旧費', 'y': 275.8},
                       {'page': 1, 'observed_name': '原子力災害',
                        'corrected_name': '原子力災害復旧費', 'y': 268.4}]
        result = conserve(chars, nodes, [], page_sizes=SIZES, corrections=corrections)
        self.assertEqual((result['totals']['dropped'], result['totals']['invented']), (0, 0))

    def test_halfwidth_kana_with_voiced_marks_match_the_composed_name(self):
        chars = printed(((100, 100, 160, 110), 'ｶﾞｷﾞｸﾞ'))
        result = conserve(chars, [node('ガギグ', (100, 100, 160, 110))], [], page_sizes=SIZES)
        self.assertEqual((result['totals']['dropped'], result['totals']['invented']), (0, 0))

    def counts(self, chars, nodes, amounts=(), **options):
        totals = conserve(chars, nodes, list(amounts), page_sizes=SIZES, **options)['totals']
        return totals['dropped'], totals['invented']

    def test_two_tight_lines_of_one_name_are_read_line_by_line(self):
        chars = printed(((411, 200, 460, 213), '負担金補助'), ((393, 205, 402, 218), '18'), ((411, 206, 460, 219), '及び交付金'))
        name = node('負担金補助及び交付金', (393, 200, 460, 219), code='18')
        self.assertEqual(self.counts(chars, [name]), (0, 0))
        self.assertEqual(self.counts(chars, [node('負担金補助', (393, 200, 460, 219), code='18')]), (5, 0))

    def test_a_line_of_the_name_just_outside_its_box_is_printed(self):
        chars = printed(((470, 167.5, 537, 176.2), '負担金補助及び交'), ((461, 173.3, 470, 181.9), '18'),
                        ((470, 179, 478, 187.6), '付'), ((529, 179, 537, 187.6), '金'))
        self.assertEqual(self.counts(chars, [node('負担金補助及び交付金', (461, 173.1, 537, 187.4), code='18')]), (0, 0))

    def test_letters_spread_past_the_box_belong_to_the_name(self):
        chars = printed(*(((x, 391, x + 9, 401), c) for x, c in zip((108, 125, 142, 159, 176), '地域施設費')))
        self.assertEqual(self.counts(chars, [node('地域施設費', (96, 391.2, 153, 401.1))]), (0, 0))

    def test_an_unread_line_beside_or_under_the_name_stays_dropped(self):
        chars = printed(((100, 100, 160, 110), '災害救助費'), ((100, 112, 180, 122), '消耗品等需用費'), ((180, 100, 240, 110), '指定管理料等'))
        self.assertEqual(self.counts(chars, [node('災害救助費', (100, 100, 160, 110))]), (13, 0))

    def test_a_name_ending_on_the_next_page_is_printed_and_a_cut_one_is_dropped(self):
        chars = printed(((436, 740, 499, 750), '使用料及び')) + printed(((449, 135, 499, 145), '賃借料'), page=2)
        self.assertEqual(self.counts(chars, [node('使用料及び賃借料', (436, 740, 499, 750))]), (0, 0))
        self.assertEqual(self.counts(chars, [node('使用料及び', (436, 740, 499, 750))]), (3, 0))

    def test_the_rest_of_a_name_in_two_lines_or_one_character_under_its_column_on_the_next_page_is_printed(self):
        chars = printed(((370, 542, 409, 550), '18負担金補'))
        chars += printed(((378, 100, 409, 108), '助及び交'), ((378, 111, 393, 119), '付金'), page=2)
        self.assertEqual(self.counts(chars, [node('負担金補助及び交付金', (370, 542, 409, 550), code='18')]), (0, 0))
        chars = printed(((451, 782, 466, 791), '8旅')) + printed(((460, 127, 469, 136), '費'), page=2)
        self.assertEqual(self.counts(chars, [node('旅費', (451, 782, 466, 791), code='8')]), (0, 0))
        chars = printed(((422, 558, 479, 566), '18負担金、補助')) + printed(((415, 88, 419, 95), '1'), ((436, 88, 472, 95), '及び交付金'), page=2)
        self.assertEqual(self.counts(chars, [node('負担金、補助及び交付金', (422, 558, 479, 566), code='18')])[1], 0)
        elsewhere = printed(((451, 782, 466, 791), '8旅')) + printed(((60, 127, 69, 136), '費'), page=2)
        self.assertEqual(self.counts(elsewhere, [node('旅費', (451, 782, 466, 791), code='8')]), (1, 1))

    def test_text_shared_by_two_outputs_is_not_invented(self):
        chars = printed(((291, 417, 354, 426), '共済組合負担金'), ((300, 430, 390, 439), '（翌年度へ繰越明許費'), ((460, 430, 498, 439), '69,000）'))
        nodes = [node('（翌年度へ繰越明許費', (300, 430, 390, 439)), node('共済組合負担金（翌年度へ繰越明許費69,000）', (291, 417, 354, 426))]
        self.assertEqual(self.counts(chars, nodes, [amount('69,000', (460, 430, 498, 439))]), (0, 0))

    def test_departments_printed_apart_or_on_an_earlier_page_are_printed(self):
        chars = printed(((30, 100, 60, 110), '学務課'), ((30, 180, 80, 190), '学校施設課'))
        chars += printed(((30, 300, 90, 310), '小学校管理'), page=2)
        joined = node('小学校管理', (30, 300, 90, 310), department='学務課・学校施設課', page=2)
        self.assertEqual(self.counts(chars, [joined])[1], 0)
        self.assertEqual(self.counts(chars, [{**joined, 'department_text': '指導課'}])[1], 3)

    def test_a_frame_word_split_across_the_title_lines_is_the_page_frame(self):
        chars = printed(((100, 22, 500, 32), '令和7年度福島市公設地方卸売市場事業費特別会計歳入歳出決算事項別明細'),
                        ((500, 31, 510, 41), '書'),
                        ((100, 100, 160, 110), '使用料及び手数料'), ((300, 100, 360, 110), '500'))
        result = conserve(chars, [node('使用料及び手数料', (100, 100, 160, 110))],
                          [amount('500', (300, 100, 360, 110))], page_sizes=SIZES)
        self.assertEqual(result['totals']['dropped'], 0)

    def test_a_frame_word_split_by_the_page_number_is_the_page_frame(self):
        chars = printed(((100, 22, 500, 32), '令和7年度福島市公設地方卸売市場事業費特別会計歳入歳出決算事項別明細-156-'),
                        ((500, 31, 510, 41), '書'),
                        ((100, 100, 160, 110), '使用料及び手数料'), ((300, 100, 360, 110), '500'))
        result = conserve(chars, [node('使用料及び手数料', (100, 100, 160, 110))],
                          [amount('500', (300, 100, 360, 110))], page_sizes=SIZES)
        self.assertEqual(result['totals']['dropped'], 0)

    def test_a_lone_character_under_a_line_without_a_frame_word_is_dropped(self):
        chars = printed(((100, 22, 300, 32), '令和7年度福島市'),
                        ((300, 31, 310, 41), '書'),
                        ((100, 100, 160, 110), '使用料及び手数料'), ((300, 100, 360, 110), '500'))
        result = conserve(chars, [node('使用料及び手数料', (100, 100, 160, 110))],
                          [amount('500', (300, 100, 360, 110))], page_sizes=SIZES)
        self.assertEqual(result['totals']['dropped'], len('令和7年度福島市書'))

    def test_total_row_level_title_and_column_headings_are_the_frame_of_the_table(self):
        chars = printed(((100, 100, 300, 110), '4衛生費16,917,459千円'), ((100, 120, 160, 130), '科'), ((200, 120, 260, 130), '本年度予算額'),
                        ((100, 200, 160, 210), '衛生費'), ((200, 200, 260, 210), '500'), ((100, 400, 160, 410), '歳出合計'), ((200, 400, 260, 410), '9,000'))
        nodes = [{**node('衛生費', (100, 200, 160, 210)), 'level_header': '款'}]
        self.assertEqual(self.counts(chars, nodes, [amount('500', (200, 200, 260, 210))]), (0, 0))

    def test_words_under_the_funding_heading_are_funding_and_the_explanation_is_not(self):
        chars = printed(((300, 100, 360, 110), '国庫支出金'), ((370, 100, 430, 110), '一般財源'), ((500, 100, 560, 110), '説明'),
                        ((100, 200, 160, 210), '道路費'), ((200, 200, 240, 210), '500'), ((300, 200, 360, 210), '使用料及び手'),
                        ((300, 212, 330, 222), '数料'), ((500, 200, 560, 210), '指定管理料等'))
        result = conserve(chars, [node('道路費', (100, 200, 160, 210))], [amount('500', (200, 200, 240, 210))], page_sizes=SIZES)
        self.assertEqual((result['totals']['by_kind'], result['totals']['dropped']), ({'財源内訳': 8}, 6))

    def test_an_explanation_printed_under_the_funding_heading_is_dropped(self):
        chars = printed(((100, 100, 160, 110), '国庫支出金'), ((300, 100, 360, 110), '一般財源'), ((100, 200, 160, 210), '作成等委託'),
                        ((500, 200, 540, 210), '500'), ((120, 212, 170, 222), '広報誌作成'))
        nodes = [node('作成等委託', (100, 200, 160, 210))]
        self.assertEqual(self.counts(chars, nodes, [amount('500', (500, 200, 540, 210))]), (5, 0))

    def test_a_project_name_running_into_the_funding_column_leaves_it_the_funding_column(self):
        chars = printed(((240, 100, 300, 110), '国庫支出金'), ((370, 100, 430, 110), '一般財源'), ((30, 200, 250, 210), '町単独在宅心身障害者福祉手当給付事業費'),
                        ((500, 200, 540, 210), '500'), ((300, 212, 380, 222), '都福祉費負担金'))
        nodes = [node('町単独在宅心身障害者福祉手当給付事業費', (30, 200, 250, 210))]
        result = conserve(chars, nodes, [amount('500', (500, 200, 540, 210))], page_sizes=SIZES)
        self.assertEqual((result['totals']['by_kind'], result['totals']['dropped']), ({'財源内訳': 7}, 0))

    def test_sentences_printed_under_the_funding_heading_are_dropped(self):
        chars = printed(((100, 100, 160, 110), '国庫支出金'), ((400, 100, 460, 110), '一般財源'), ((30, 200, 90, 210), '開発費'),
                        ((500, 200, 540, 210), '500'), ((120, 312, 280, 322), 'まちの活動を支援するため、'), ((120, 324, 260, 334), '専門家の派遣を行う'))
        nodes = [node('開発費', (30, 200, 90, 210))]
        self.assertEqual(self.counts(chars, nodes, [amount('500', (500, 200, 540, 210))]), (21, 0))

    def test_a_name_repeating_its_own_printed_text_is_invented(self):
        chars = printed(((100, 100, 130, 110), '道路費'), ((300, 100, 330, 110), '500'))
        nodes = [node('道路費道路費', (100, 100, 130, 110))]
        self.assertEqual(self.counts(chars, nodes, [amount('500', (300, 100, 330, 110))]), (0, 3))

    def test_an_explanation_naming_a_funding_source_does_not_make_a_funding_column(self):
        chars = printed(((100, 100, 300, 110), '国庫支出金と地方債を活用して道路の整備を進める事業に要する経費'),
                        ((100, 200, 160, 210), '道路費'), ((500, 200, 540, 210), '500'), ((180, 212, 280, 222), '街路樹の手入れ'))
        nodes = [node('道路費', (100, 200, 160, 210))]
        self.assertEqual(self.counts(chars, nodes, [amount('500', (500, 200, 540, 210))])[0],
                         len('国庫支出金と地方債を活用して道路の整備を進める事業に要する経費街路樹の手入れ'))

    def test_an_explanation_running_into_the_funding_column_is_dropped_whole(self):
        chars = printed(((300, 100, 360, 110), '国庫支出金'), ((370, 100, 430, 110), '一般財源'), ((100, 200, 160, 210), '道路費'),
                        ((500, 200, 540, 210), '500'), ((180, 212, 320, 222), '市税の賦課徴収に要する経費'))
        nodes = [node('道路費', (100, 200, 160, 210))]
        self.assertEqual(self.counts(chars, nodes, [amount('500', (500, 200, 540, 210))]), (13, 0))


if __name__ == '__main__':
    unittest.main()
