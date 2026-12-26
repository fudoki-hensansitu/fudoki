from __future__ import annotations

import unittest

from ingestion.lib.name_warnings_checks import suffix_warnings, unseen_names


def row(**overrides):
    base = {'jurisdiction_code': '131016', 'fiscal_year': 2025, 'document_kind': 'settlement',
            'direction': '歳出', 'account_name': '一般会計', 'line': '科目', 'level': 'kou',
            'name': '総務管理費', 'source_page': 12, 'source_line': None}
    base.update(overrides)
    return base


class SuffixWarningsTest(unittest.TestCase):
    def test_kan_kou_ending_with_fee_or_money_pass(self):
        rows = [row(name='総務費', level='kan'), row(name='諸支出金', level='kan'),
                row(name='公債費', level='kou'), row(name='利子', level='kou'),
                row(name='後期高齢者支援金等', level='kan'), row(name='市債', level='kou')]
        self.assertEqual(suffix_warnings(rows), [])

    def test_cut_name_is_flagged(self):
        # #1431 の 129 頁の項「特別支援学校費」が「特別支援学」になる誤り。
        rows = [row(name='特別支援学', source_page=129)]
        self.assertEqual([item['name'] for item in suffix_warnings(rows)], ['特別支援学'])

    def test_heading_read_as_a_subject_is_flagged(self):
        # #1377 の見出し「②復興関連予算の内訳」が款として入る誤り。
        rows = [row(name='②復興関連予算の内訳', level='kan')]
        self.assertEqual([item['name'] for item in suffix_warnings(rows)], ['②復興関連予算の内訳'])

    def test_unit_in_a_subject_name_is_flagged(self):
        # #1432 の項の名前に「(単位千円)」が付く誤り。
        rows = [row(name='事務費(単位千円)')]
        self.assertEqual([item['name'] for item in suffix_warnings(rows)], ['事務費(単位千円)'])

    def test_moku_and_detail_and_revenue_are_not_checked(self):
        rows = [row(name='一般管理事業', level='moku'), row(name='○○事業', line='内訳', level=None),
                row(name='市税', direction='歳入', line='科目', level='kan')]
        self.assertEqual(suffix_warnings(rows), [])

    def test_empty_name_is_skipped(self):
        self.assertEqual(suffix_warnings([row(name='  ')]), [])


class UnseenNamesTest(unittest.TestCase):
    def test_name_seen_elsewhere_is_not_flagged(self):
        after = [row(name='総務管理費')]
        self.assertEqual(unseen_names(after, {'総務管理費', '議会費'}), [])

    def test_name_seen_nowhere_is_flagged(self):
        after = [row(name='七ンター運営費')]
        found = unseen_names(after, {'総務管理費'})
        self.assertEqual([item['name'] for item in found], ['七ンター運営費'])

    def test_misread_and_prefixed_names_are_flagged(self):
        # #1363 の「.参議院議員通常選挙費」、#1456 の「O元金」は、ほかで見ない名前。
        after = [row(name='.参議院議員通常選挙費', level='moku'),
                 row(name='O元金', level='moku'),
                 row(name='事務費(単位:千円)', line='内訳', level=None)]
        known = {'参議院議員通常選挙費', '元金', '事務費', '総務管理費'}
        found = unseen_names(after, known)
        self.assertEqual([item['name'] for item in found],
                         ['.参議院議員通常選挙費', 'O元金', '事務費(単位:千円)'])

    def test_reconversion_of_the_same_document_is_not_flagged(self):
        # 公開中の同じ資料に同じ名前があれば、取り込み直しでは拾わない。
        after = [row(name='ふるさと納税推進事業', line='内訳', level=None)]
        self.assertEqual(unseen_names(after, {'ふるさと納税推進事業'}), [])

    def test_empty_name_is_skipped(self):
        self.assertEqual(unseen_names([row(name='')], {'総務管理費'}), [])


if __name__ == '__main__':
    unittest.main()
