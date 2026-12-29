import unittest

from ingestion.generic.coded_department_line_test import read
from ingestion.generic.detail_groups_test import note, subject


class ParenthesizedDepartmentsTest(unittest.TestCase):
    QUIRKS = {'parenthesized_departments': True}

    def test_a_department_in_parens_at_the_end_of_a_name_is_not_part_of_the_name(self):
        self.assertEqual(read([
            *subject('1', '議会費', 110, '9,608'),
            *note('議員報酬等に要する経費(議会事務局)', 110, '171,817'),
            *note('職員人件費に要する経費(職員課)', 122, '51,140')], quirks=self.QUIRKS), [
                (1, None, '議員報酬等に要する経費', '議会事務局'),
                (1, None, '職員人件費に要する経費', '職員課')])

    def test_several_departments_in_one_paren_stay_together(self):
        self.assertEqual(read([
            *subject('1', '民生費', 110, '9,608'),
            *note('後期高齢者医療保険料収納事務に要する経費(市民課、納税課)', 110, '1,000')],
            quirks=self.QUIRKS),
            [(1, None, '後期高齢者医療保険料収納事務に要する経費', '市民課、納税課')])

    def test_a_paren_before_the_department_stays_in_the_name(self):
        self.assertEqual(read([
            *subject('1', '民生費', 110, '9,608'),
            *note('積立金(積増分)(財政課、会計課)', 110, '1,000')], quirks=self.QUIRKS),
            [(1, None, '積立金(積増分)', '財政課、会計課')])

    def test_a_paren_that_is_not_a_department_stays_in_the_name(self):
        self.assertEqual(read([
            *subject('1', '民生費', 110, '9,608'),
            *note('職員共済組合負担金(一般職)', 110, '1,000'),
            *note('特別徴収保険料還付金(過年度分)', 122, '2,000'),
            *note('児童扶養手当給付費(第1子)', 134, '3,000')], quirks=self.QUIRKS), [
                (1, None, '職員共済組合負担金(一般職)', None),
                (1, None, '特別徴収保険料還付金(過年度分)', None),
                (1, None, '児童扶養手当給付費(第1子)', None)])

    def test_without_the_quirk_the_department_stays_in_the_name(self):
        self.assertEqual(read([
            *subject('1', '議会費', 110, '9,608'),
            *note('議員報酬等に要する経費(議会事務局)', 110, '171,817')], quirks={}),
            [(1, None, '議員報酬等に要する経費(議会事務局)', None)])


if __name__ == '__main__':
    unittest.main()
