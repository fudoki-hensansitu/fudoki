import unittest

from ingestion.fiscal.layouts.settlement_statement.statement import Box, Builder, Line
from ingestion.lib.lookalike_checks import check_names, suspicious
from ingestion.lib.ocr_lookalikes import correct, read_as_printed


class OcrLookalikesTest(unittest.TestCase):
    def test_misread_characters_become_the_printed_ones(self):
        for observed, printed in (
                ('通所サ一ビス事業', '通所サービス事業'), ('地域包括支援センタ一運営', '地域包括支援センター運営'),
                ('センタ一一般管理費', 'センター一般管理費'), ('ナルコンピユ一夕機器等', 'ナルコンピュータ機器等'),
                ('個人番号力一ド交付', '個人番号カード交付'), ('家屋壳払収入', '家屋売払収入'),
                ('児童于当', '児童手当'), ('繰人金', '繰入金'), ('訪間看護', '訪問看護'), ('道路橋りよう費', '道路橋りょう費'),
                ('地域コミユニテイ醸成', '地域コミュニティ醸成'),
                ('待機児童ゼ口の継続', '待機児童ゼロの継続'), ('・力ン類収集運搬', '・カン類収集運搬'), ('自動ロ座引落', '自動口座引落'),
                ('侵入ロ閉塞工事', '侵入口閉塞工事'), ('小児総合医療七ンター', '小児総合医療センター'),
                ('夜間急患也ンター費', '夜間急患センター費'), ('更新用ンフトウェア借上料', '更新用ソフトウェア借上料'),
                ('骨髄移植下ナー', '骨髄移植ドナー'), ('ホームヘルプサー"ス', 'ホームヘルプサービス')):
            with self.subTest(observed):
                self.assertEqual(read_as_printed(observed), printed)
                self.assertFalse(suspicious(printed))

    def test_printed_names_stay(self):
        for name in ('コミュニティプラザ一之江使用料', 'デジタル一眼レフカメラ', 'シティハイツ一ツ木建替', 'サロン一時利用', 'カメラ一括更新',
                     'エフエム放送委託', '人力車', '出力データ', '口コミ', '夕食サービス夕方', '人件費', '期間', '白金台', 'ショートステイ',
                     'デイサービス', 'スポーツクラブ', '三カ年計画', '上木崎', '地域活動の細目', '一般会計', '八ケ岳林間学園',
                     'ウオーキング', 'シヤチハタ', 'キヤノン', 'リテイル', '工事請負費', '消費税', '二コマ', '七夕ナイト', '朝夕バス', '地下ナビ'):
            with self.subTest(name):
                self.assertEqual(read_as_printed(name), name)

    def test_a_name_that_stays_suspicious_stops(self):
        nodes = [{'physical_page': 3, 'name_text': name} for name in ('サ一ビス', '介護諸費赛', '一般管理費')]
        self.assertEqual(correct(nodes), ['3頁 サ一ビス→サービス'])
        with self.assertRaisesRegex(ValueError, '3頁 介護諸費赛'):
            check_names(nodes, [])
        check_names(nodes, [{'name': '介護諸費赛'}])
        with self.assertRaisesRegex(ValueError, '一般管理費'):
            check_names(nodes, [{'name': '介護諸費赛'}, {'name': '一般管理費'}])

    def test_a_subject_misread_on_one_page_stays_one_node(self):
        builder = Builder('general')
        line = Line([Box('b', 1, '介護サービス費', 10, 10, 80, 20)])
        first = builder.node(None, '科目', 1, '款', '1', '介護サービス費', line, 1, reuse=True)
        self.assertIs(builder.node(None, '科目', 1, '款', '1', '介護サ一ビス費', line, 2, reuse=True), first)


if __name__ == '__main__':
    unittest.main()
