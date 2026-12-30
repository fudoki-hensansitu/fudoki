import unittest

from ingestion.lib.mixed_name_checks import check_names


class MixedNamesTest(unittest.TestCase):
    def check(self, name: str, jurisdiction: str = '132144', axis: str = '説明', year: int = 2026) -> None:
        check_names({'target': {'jurisdiction': jurisdiction, 'fiscal_year': year}}, 'general',
                    [{'physical_page': 1, 'axis_header': axis, 'name_text': name}])

    def test_a_project_code_or_a_head_count_in_a_name_stops_the_table(self):
        for name in ('0126000障害福祉課日中一時支援事業に要する経費', '1,000,100保険年金課葬祭費', '職員人件費52人(1人)※', '職員人件費1,234人(1,000人)※',
                     '街路事業費(補助)1人'):
            with self.subTest(name), self.assertRaisesRegex(ValueError, '1頁 '):
                self.check(name)

    def test_a_dai_number_in_a_name_stops_the_table(self):
        for name in ('第1款資本的支出', '第1項建設改良費', '第2項企業債償還金', '第1目給水収益', '第1節水道使用料'):
            with self.subTest(name), self.assertRaisesRegex(ValueError, '1頁 '):
                self.check(name)

    def test_numbers_that_belong_to_a_name_pass(self):
        for name in ('2030ビジョン推進事業経費', '110番非常通報装置', '1120歳のつどい事業', '89,600円×1人×12月', '1,234,000円×2回',
                     '放課後児童クラブ(定員40人)', '日中一時支援事業に要する経費', '第3子以降副食費無償化事業費', '第1号被保険者保険料還付金',
                     '第1項目の整理', '第1款から第2款へ流用', '第1款の執行', '第1款',
                     '第1款に係る経費', '第1款及び第2款', '第1款又は第2款', '第1款若しくは第2款',
                     '第1款並びに第2款', '第1款ないし第2款', '第1款乃至第2款', '第1款または第2款',
                     '第1款あるいは第2款', '第1款或いは第2款', '第1款もしくは第2款'):
            with self.subTest(name):
                self.check(name)
        self.check('職員52人', axis='注記')

    def test_a_jurisdiction_still_to_be_fixed_passes_only_for_what_it_is_listed_for(self):
        self.check('職員人件費52人', '132128', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('0126000日中一時支援事業', '132128')

    def test_the_code_exemption_is_per_fiscal_year(self):
        self.check('0100100議員報酬等に要する経費', '132276', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('0100100議員報酬等に要する経費', '132276', year=2026)

    def test_the_exemption_is_per_fiscal_year(self):
        self.check('職員人件費52人', '132128', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132128', year=2026)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132128', year=2027)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '092029', year=2026)
        self.check('職員人件費52人', '092037', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '092037', year=2026)
        self.check('職員人件費52人', '092088', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '092088', year=2026)
        self.check('職員人件費52人', '131059', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '131059', year=2026)
        self.check('職員人件費52人', '132021', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132021', year=2026)
        self.check('職員人件費52人', '131067', year=2024)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '131067', year=2023)
        self.check('職員人件費52人', '132195', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132195', year=2026)
        self.check('職員人件費52人', '132012', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132012', year=2026)
        self.check('職員人件費52人', '132101', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132101', year=2026)
        self.check('職員人件費52人', '131237', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '131237', year=2026)
        self.check('職員人件費52人', '132047', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132047', year=2026)
        self.check('職員人件費52人', '133035', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '133035', year=2026)
        self.check('職員人件費52人', '132080', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132080', year=2026)
        self.check('職員人件費52人', '132152', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132152', year=2026)
        self.check('職員人件費52人', '132055', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132055', year=2026)
        self.check('職員人件費52人', '132292', year=2025)
        with self.assertRaisesRegex(ValueError, '1頁 '):
            self.check('職員人件費52人', '132292', year=2026)


if __name__ == '__main__':
    unittest.main()
