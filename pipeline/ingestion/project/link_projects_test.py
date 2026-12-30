import json
import unittest

from ingestion.project.link_projects import link


def row(detail_id, year, names, parent=None, kind='initial', order=0, moku='保育園費', department=''):
    return (detail_id, parent, '131091', year, kind, '一般会計', '民生費', '児童福祉費', moku,
            json.dumps(names, ensure_ascii=False), names[-1], order, department)


class LinkPreviousTest(unittest.TestCase):
    def ids(self, rows):
        return {d: p for d, p, _ in link(rows)}

    def test_年度で変わる数を名前に印字した事業は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['私立保育園費']), row('a1', 2024, ['私立保育園費', '区内私立保育園経費105園定員7,701人'], 'a'),
            row('b', 2025, ['私立保育園費']), row('b1', 2025, ['私立保育園費', '区内私立保育園経費105園定員7,576人'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])

    def test_人数を名前から外した事業は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['職員費']), row('a1', 2025, ['職員費', '職員費一般職290人再任用職等10人'], 'a'),
            row('b', 2026, ['職員費']), row('b1', 2026, ['職員費', '職員費'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])

    def test_人数の無い役職語だけが末尾に残る名前も前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['職員費']), row('a1', 2025, ['職員費', '職員費一般職130人再任用職等'], 'a'),
            row('b', 2026, ['職員費']), row('b1', 2026, ['職員費', '職員費'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])

    def test_区切りの内訳の人数は数を除いて前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['人件費']), row('a1', 2025, ['人件費', '一般職給82人・一般職12人・再任用6人'], 'a'),
            row('b', 2026, ['人件費']), row('b1', 2026, ['人件費', '一般職給・一般職・再任用'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])

    def test_人数の付かない役職語は除かない(self):
        ids = self.ids([
            row('a', 2025, ['人件費']), row('a1', 2025, ['人件費', '一般職人件費'], 'a'),
            row('b', 2026, ['人件費']), row('b1', 2026, ['人件費', '人件費'], 'b'),
        ])
        self.assertNotEqual(ids['a1'], ids['b1'])

    def test_役職語と人数だけの名前は役職語を残して前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['人件費']), row('a1', 2025, ['人件費', '一般職96人'], 'a'), row('a2', 2025, ['人件費', '給料一般職145人'], 'a'),
            row('b', 2026, ['人件費']), row('b1', 2026, ['人件費', '一般職'], 'b'), row('b2', 2026, ['人件費', '給料一般職'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])
        self.assertEqual(ids['a2'], ids['b2'])

    def test_給の付く役職語と再任用の人数を外した事業は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['人事管理経費']), row('a1', 2025, ['人事管理経費', '一般職給26人再任用3人'], 'a'),
            row('b', 2026, ['人事管理経費']), row('b1', 2026, ['人事管理経費', '一般職給'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])

    def test_特別職給の人数を外した事業は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['人事管理経費']), row('a1', 2025, ['人事管理経費', '特別職給2人'], 'a'),
            row('b', 2026, ['人事管理経費']), row('b1', 2026, ['人事管理経費', '特別職給'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])

    def test_再任用の人数だけが増えた事業は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['人事管理経費']), row('a1', 2025, ['人事管理経費', '一般職給10人'], 'a'),
            row('b', 2026, ['人事管理経費']), row('b1', 2026, ['人事管理経費', '一般職給10人再任用1人'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])

    def test_給の付く役職語の事業は目ごとに前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['人事管理経費'], moku='総務管理費'),
            row('a1', 2025, ['人事管理経費', '一般職給10人再任用1人'], 'a', moku='総務管理費'),
            row('c', 2025, ['人事管理経費'], moku='戸籍住民基本台帳費'),
            row('c1', 2025, ['人事管理経費', '一般職給21人再任用1人'], 'c', moku='戸籍住民基本台帳費'),
            row('b', 2026, ['人事管理経費'], moku='総務管理費'),
            row('b1', 2026, ['人事管理経費', '一般職給'], 'b', moku='総務管理費'),
            row('d', 2026, ['人事管理経費'], moku='戸籍住民基本台帳費'),
            row('d1', 2026, ['人事管理経費', '一般職給'], 'd', moku='戸籍住民基本台帳費'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])
        self.assertEqual(ids['c1'], ids['d1'])
        self.assertNotEqual(ids['b1'], ids['d1'])

    def test_所管課の括弧が付く人数付きの名前は括弧の付く前の年度と結ぶ(self):
        ids = self.ids([
            row('a1', 2025, ['議員報酬及び期末手当等'], kind='settlement'),
            row('a2', 2025, ['議員報酬及び期末手当等議員38人[庶務調査課]']),
            row('b1', 2026, ['議員報酬及び期末手当等[庶務調査課]']),
        ])
        self.assertEqual(ids['b1'], ids['a2'])
        self.assertNotEqual(ids['b1'], ids['a1'])

    def test_人数を外すと同じ名前でも_課の違う事業より課の同じ事業と結ぶ(self):
        ids = self.ids([
            row('a1', 2025, ['職員費一般職10人'], department='高齢福祉課'),
            row('a2', 2025, ['職員費一般職'], department='介護支援室', order=1),
            row('b', 2026, ['職員費一般職11人'], department='介護支援室'),
        ])
        self.assertEqual(ids['b'], ids['a2'])

    def test_所管課が変わった人数付きの名前は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['職員費']), row('a1', 2025, ['職員費', '職員費一般職11人[労務課]'], 'a'),
            row('b', 2026, ['職員費']), row('b1', 2026, ['職員費', '職員費[庶務課]'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])

    def test_名前の末尾の所管課が年度で変わる事業は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['公園管理経費(公園緑地課)']), row('b', 2025, ['公園管理経費(緑と公園課、建築課)']),
            row('c', 2024, ['施設管理経費(中央図書館)']), row('d', 2025, ['施設管理経費(北部図書館)']),
        ])
        self.assertEqual(ids['a'], ids['b'])
        self.assertNotEqual(ids['c'], ids['d'])

    def test_所管課だけの名前の行は所管課で見分ける(self):
        ids = self.ids([
            row('a', 2024, ['一般事務費']), row('a1', 2024, ['一般事務費', '(健康課)'], 'a'), row('a2', 2024, ['一般事務費', '(学務課)'], 'a', order=1),
            row('b', 2025, ['一般事務費']), row('b1', 2025, ['一般事務費', '(学務課)'], 'b'), row('b2', 2025, ['一般事務費', '(健康課)'], 'b', order=1),
        ])
        self.assertEqual(ids['a1'], ids['b2'])
        self.assertEqual(ids['a2'], ids['b1'])

    def test_名前から外した所管課は前の年度の括弧と結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['図書館の運営に要する経費(図書館)']),
            row('b', 2025, ['図書館の運営に要する経費'], department='図書館'),
            row('c', 2024, ['施設管理経費(中央図書館)']),
            row('d', 2025, ['施設管理経費'], department='北部図書館'),
        ])
        self.assertEqual(ids['a'], ids['b'])
        self.assertNotEqual(ids['c'], ids['d'])

    def test_所管課が変わる事業は前の年度と結ばない(self):
        ids = self.ids([
            row('a', 2024, ['介護保険事務費'], department='高齢福祉課'),
            row('a2', 2024, ['介護保険事務費'], department='介護支援室', order=1),
            row('b', 2025, ['介護保険事務費'], department='介護支援課'),
        ])
        self.assertNotIn(ids['b'], {ids['a'], ids['a2']})

    def test_所管課が一部変わる事業は変わった課だけ前の年度と結ばない(self):
        ids = self.ids([
            row('a', 2024, ['介護保険事務費'], department='高齢福祉課'),
            row('a2', 2024, ['介護保険事務費'], department='介護支援室', order=1),
            row('b', 2025, ['介護保険事務費'], department='生活福祉課'),
            row('b2', 2025, ['介護保険事務費'], department='介護支援室', order=1),
        ])
        self.assertNotIn(ids['b'], {ids['a'], ids['a2']})
        self.assertEqual(ids['b2'], ids['a2'])

    def test_所管課が同じ事業は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['介護保険事務費'], department='高齢福祉課'),
            row('a2', 2024, ['介護保険事務費'], department='介護支援室', order=1),
            row('b', 2025, ['介護保険事務費'], department='高齢福祉課'),
            row('b2', 2025, ['介護保険事務費'], department='介護支援室', order=1),
        ])
        self.assertEqual(ids['b'], ids['a'])
        self.assertEqual(ids['b2'], ids['a2'])

    def test_名前の括弧から外した所管課は前の年度の括弧と結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['介護保険事務費(高齢福祉課)']),
            row('a2', 2024, ['介護保険事務費(生活福祉課)'], order=1),
            row('b', 2025, ['介護保険事務費'], department='高齢福祉課'),
            row('b2', 2025, ['介護保険事務費'], department='介護支援課', order=1),
        ])
        self.assertEqual(ids['b'], ids['a'])
        self.assertNotIn(ids['b2'], {ids['a'], ids['a2']})

    def test_親が結ばれた内訳は所管課が変われば前の年度と結ばない(self):
        ids = self.ids([
            row('p', 2024, ['親事業']),
            row('c1', 2024, ['親事業', '子事業'], 'p', department='高齢福祉課'),
            row('c2', 2024, ['親事業', '子事業'], 'p', department='介護支援室', order=1),
            row('q', 2025, ['親事業']),
            row('d1', 2025, ['親事業', '子事業'], 'q', department='高齢福祉課'),
            row('d2', 2025, ['親事業', '子事業'], 'q', department='生活福祉課', order=1),
        ])
        self.assertEqual(ids['c1'], ids['d1'])
        self.assertNotEqual(ids['c2'], ids['d2'])

    def test_親が結ばれなくても_親の並びが同じ内訳は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2025, ['福祉事業']),
            row('a1', 2025, ['福祉事業', '委託料'], 'a'),
            row('a1a', 2025, ['福祉事業', '委託料', '配食委託'], 'a1'),
            row('a2', 2025, ['福祉事業', '委託料'], 'a', order=1),
            row('a2b', 2025, ['福祉事業', '委託料', '送迎委託'], 'a2'),
            row('b', 2026, ['福祉事業']),
            row('b1', 2026, ['福祉事業', '委託料'], 'b'),
            row('b1a', 2026, ['福祉事業', '委託料', '配食委託'], 'b1'),
            row('b2', 2026, ['福祉事業', '委託料'], 'b', order=1),
            row('b2b', 2026, ['福祉事業', '委託料', '送迎委託'], 'b2'),
        ])
        self.assertEqual(ids['a1a'], ids['b1a'])
        self.assertEqual(ids['a2b'], ids['b2b'])

    def test_親が結ばれなくても_所管課が変わる内訳は前の年度と結ばない(self):
        ids = self.ids([
            row('a', 2025, ['福祉事業']),
            row('a1', 2025, ['福祉事業', '委託料'], 'a'),
            row('a1a', 2025, ['福祉事業', '委託料', '配食委託'], 'a1', department='生活福祉課'),
            row('a2', 2025, ['福祉事業', '委託料'], 'a', order=1),
            row('a2b', 2025, ['福祉事業', '委託料', '送迎委託'], 'a2'),
            row('b', 2026, ['福祉事業']),
            row('b1', 2026, ['福祉事業', '委託料'], 'b'),
            row('b1a', 2026, ['福祉事業', '委託料', '配食委託'], 'b1', department='介護支援室'),
            row('b2', 2026, ['福祉事業', '委託料'], 'b', order=1),
            row('b2b', 2026, ['福祉事業', '委託料', '送迎委託'], 'b2'),
        ])
        self.assertNotEqual(ids['a1a'], ids['b1a'])
        self.assertEqual(ids['a2b'], ids['b2b'])

    def test_親が別の課の事業と先に結ばれても_課の同じ内訳は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['予防接種'], department='保健総務課'),
            row('a1', 2024, ['予防接種', '高齢者予防接種'], 'a', department='保健総務課'),
            row('s', 2024, ['予防接種'], kind='settlement', department='保健総務課'),
            row('s1', 2024, ['予防接種', '高齢者予防接種'], 's', 'settlement', department='保健総務課'),
            row('b', 2025, ['予防接種'], department='健康医療政策課'),
            row('c', 2025, ['予防接種'], department='保健総務課', order=1),
            row('c1', 2025, ['予防接種', '高齢者予防接種'], 'c', department='保健総務課', order=1),
            row('t', 2025, ['予防接種'], kind='settlement', department='健康医療政策課'),
        ])
        self.assertEqual(ids['a1'], ids['c1'])

    def test_名前の末尾に所管課でない括弧があっても外した所管課と結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['積立金(積増分)(図書館)']),
            row('b', 2025, ['積立金(積増分)'], department='図書館'),
        ])
        self.assertEqual(ids['a'], ids['b'])

    def test_数を除くと同じ名前が複数あれば結ばない(self):
        ids = self.ids([
            row('a', 2024, ['職員費']), row('a1', 2024, ['職員費', '職員給与費17人'], 'a'), row('a2', 2024, ['職員費', '職員給与費9人'], 'a'),
            row('b', 2025, ['職員費']), row('b1', 2025, ['職員費', '職員給与費22人'], 'b'), row('b2', 2025, ['職員費', '職員給与費8人'], 'b'),
        ])
        self.assertNotIn(ids['b1'], {ids['a1'], ids['a2']})
        self.assertNotIn(ids['b2'], {ids['a1'], ids['a2']})

    def test_名前が同じ事業を先に結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['職員費']), row('a1', 2024, ['職員費', '職員給与費17人'], 'a'), row('a2', 2024, ['職員費', '職員給与費9人'], 'a'),
            row('b', 2025, ['職員費']), row('b1', 2025, ['職員費', '職員給与費17人'], 'b'), row('b2', 2025, ['職員費', '職員給与費8人'], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])
        self.assertEqual(ids['a2'], ids['b2'])

    def test_番号で見分ける事業は数を除いて結ばない(self):
        ids = self.ids([
            row('a', 2024, ['学校改築費']), row('a1', 2024, ['学校改築費', '区立第1小学校改築事業'], 'a'),
            row('b', 2025, ['学校改築費']), row('b1', 2025, ['学校改築費', '区立第2小学校改築事業'], 'b'),
        ])
        self.assertNotEqual(ids['a1'], ids['b1'])

    def test_名前の末尾の式が年度で変わる事業は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['療養給付費']), row('a1', 2024, ['療養給付費', '7歳~69歳分16,124,513×0.7='], 'a'),
            row('a2', 2024, ['療養給付費', '0歳~6歳分268,062×0.8='], 'a'),
            row('b', 2025, ['療養給付費']), row('b1', 2025, ['療養給付費', '7歳~69歳分16,026,551×0.7='], 'b'),
            row('b2', 2025, ['療養給付費', '0歳~6歳分177,194×0.8='], 'b'),
        ])
        self.assertEqual(ids['a1'], ids['b1'])
        self.assertEqual(ids['a2'], ids['b2'])

    def test_当初予算が課で分かれ決算が1行の事業は_予算どうし決算どうしで前の年度と結ぶ(self):
        ids = self.ids([
            row('a1', 2024, ['人事管理[職員課]']), row('a2', 2024, ['人事管理[安全衛生課]'], order=1), row('s', 2024, ['人事管理'], kind='settlement'),
            row('b1', 2025, ['人事管理[安全衛生課]']), row('b2', 2025, ['人事管理[職員課]'], order=1), row('t', 2025, ['人事管理'], kind='settlement'),
        ])
        self.assertEqual(ids['a1'], ids['b2'])
        self.assertEqual(ids['a2'], ids['b1'])
        self.assertEqual(ids['s'], ids['t'])
        self.assertEqual(len(set(ids.values())), 3)

    def test_同じ名前の課が両方入れ替わった事業は結ばない(self):
        ids = self.ids([
            row('a1', 2024, ['人事管理[職員課]']), row('a2', 2024, ['人事管理[安全衛生課]'], order=1),
            row('b1', 2025, ['人事管理[人事課]']), row('b2', 2025, ['人事管理[健康課]'], order=1),
        ])
        self.assertEqual(len(set(ids.values())), 4)

    def test_同じ名前の親が複数あっても_名前の並びが1つだけの内訳は前の年度と結ぶ(self):
        ids = self.ids([
            row('a', 2024, ['母子保健']), row('a1', 2024, ['母子保健', '歯科検診'], 'a'), row('a2', 2024, ['母子保健', '消耗品費'], 'a'),
            row('b', 2024, ['母子保健'], order=1), row('b2', 2024, ['母子保健', '消耗品費'], 'b'),
            row('c', 2025, ['母子保健']), row('c2', 2025, ['母子保健', '消耗品費'], 'c'),
            row('d', 2025, ['母子保健'], order=1), row('d1', 2025, ['母子保健', '歯科検診'], 'd'), row('d2', 2025, ['母子保健', '消耗品費'], 'd'),
        ])
        self.assertEqual(ids['a1'], ids['d1'])
        self.assertFalse({ids['a2'], ids['b2']} & {ids['c2'], ids['d2']})


class BuildYearsTest(unittest.TestCase):
    def test_決算が目を印字しない事業は_同じ項に1つだけの同じ名前の予算と結ぶ(self):
        ids = {d: p for d, p, _ in link([
            row('a', 2025, ['給付経費']), row('a1', 2025, ['給付経費', '委託料'], 'a'),
            row('s', 2025, ['給付経費'], kind='settlement', moku=''), row('s1', 2025, ['給付経費', '委託料'], 's', 'settlement', moku=''),
        ])}
        self.assertEqual(ids['a'], ids['s'])
        self.assertEqual(ids['a1'], ids['s1'])

    def test_同じ名前の予算が複数の目にあれば_目を印字しない決算とは結ばない(self):
        ids = {d: p for d, p, _ in link([
            row('a', 2025, ['給付経費']), row('b', 2025, ['給付経費'], moku='総務費'), row('s', 2025, ['給付経費'], kind='settlement', moku=''),
        ])}
        self.assertEqual(len(set(ids.values())), 3)

    def test_目を印字した決算は_違う目の同じ名前の予算と結ばない(self):
        ids = {d: p for d, p, _ in link([row('a', 2025, ['給付経費']), row('s', 2025, ['給付経費'], kind='settlement', moku='総務費')])}
        self.assertNotEqual(ids['a'], ids['s'])

    def test_当初予算と決算で末尾の式が違う事業は同じ年度に結ぶ(self):
        ids = {d: p for d, p, _ in link([
            row('a', 2025, ['療養給付費']), row('a1', 2025, ['療養給付費', '7歳~69歳分16,026,551×0.7='], 'a'),
            row('a2', 2025, ['療養給付費', '0歳~6歳分177,194×0.8='], 'a'),
            row('s', 2025, ['療養給付費'], kind='settlement'), row('s1', 2025, ['療養給付費', '7歳~69歳分0.7'], 's', 'settlement'),
            row('s2', 2025, ['療養給付費', '0歳~6歳分0.8'], 's', 'settlement'),
        ])}
        self.assertEqual(ids['a1'], ids['s1'])
        self.assertEqual(ids['a2'], ids['s2'])
        self.assertNotEqual(ids['a1'], ids['a2'])

    def test_当初予算は定員_決算は延べ人数を印字する事業は同じ年度に結ぶ(self):
        ids = {d: p for d, p, _ in link([
            row('a', 2025, ['私立保育園費']), row('a1', 2025, ['私立保育園費', '区内私立保育園経費105園定員7,576人'], 'a'),
            row('s', 2025, ['私立保育園費'], kind='settlement'),
            row('s1', 2025, ['私立保育園費', '区内私立保育園経費105園延82,972人'], 's', 'settlement'),
        ])}
        self.assertEqual(ids['a1'], ids['s1'])

    def test_数を除いて結ぶ子は同じ親の中だけで結ぶ(self):
        ids = {d: p for d, p, _ in link([
            row('a', 2025, ['施設10人']), row('a1', 2025, ['施設10人', '委託費100円'], 'a'),
            row('b', 2025, ['施設20人']), row('b1', 2025, ['施設20人', '委託費200円'], 'b'),
            row('t', 2025, ['施設20人'], kind='settlement', order=0), row('t1', 2025, ['施設20人', '委託費300円'], 't', 'settlement', order=1),
            row('s', 2025, ['施設10人'], kind='settlement', order=2), row('s1', 2025, ['施設10人', '委託費400円'], 's', 'settlement', order=3),
        ])}
        self.assertEqual(ids['a'], ids['s'])
        self.assertEqual(ids['b'], ids['t'])
        self.assertEqual(ids['a1'], ids['s1'])
        self.assertEqual(ids['b1'], ids['t1'])


if __name__ == '__main__':
    unittest.main()


class ProjectIdTest(unittest.TestCase):
    def ids(self, rows):
        return {d: p for d, p, _ in link(rows)}

    def test_過去の年度を足しても事業IDは変わらない(self):
        later = [row('b', 2025, ['保育園費']), row('b1', 2025, ['保育園費', '園舎改修'], 'b')]
        before = self.ids(later)
        after = self.ids([row('a', 2024, ['保育園費']), row('a1', 2024, ['保育園費', '園舎改修'], 'a'), *later])
        self.assertEqual(before['b1'], after['b1'])
        self.assertEqual(after['a1'], after['b1'])

    def test_同じ鍵の事業のIDは行の並びに左右されない(self):
        rows = [row('a', 2025, ['保育園費']), row('a1', 2025, ['保育園費', '運営費'], 'a', order=1),
                row('a2', 2025, ['保育園費', '運営費'], 'a', order=2)]
        ids = self.ids(rows)
        self.assertEqual(ids, self.ids(rows[::-1]))
        self.assertNotEqual(ids['a1'], ids['a2'])
