import json
import unittest

from ingestion.generic.patterns import load
from ingestion.generic.reading import declaration_path
from ingestion.lib.node_tables import migrate_rows

PROFILE = 'fiscal/jurisdictions/132012/layouts/text_settlement_report/reading.json'
WORKFLOW = {'reading': {'pattern': 'narrative_results', 'profile': PROFILE},
            'components': ['narrative_subjects', 'narrative_projects']}


def word(text, x, y, right=None):
    width = 9. * len(text)
    x0 = right - width if right is not None else x
    return {'text': text, 'xMin': x0, 'yMin': y, 'xMax': x0 + width, 'yMax': y + 10.}


class NarrativeResultsTests(unittest.TestCase):
    def setUp(self):
        self.reader = load('reading', 'narrative_results').Reader(json.loads(declaration_path(PROFILE).read_text()), WORKFLOW)

    def read(self, *lines, jigyo=None):
        reader = self.reader
        builder = reader.Builder(reader)
        builder.detail_cols = reader.detail_columns(reader.DEFAULT_FUNDS)
        heading = jigyo or [word('1', 46, 60), word('人事管理', 60, 60), word('職員課', 0, 60, right=401),
                            word('（9,000,000）', 0, 60, right=505), word('8,000,000', 0, 60, right=583)]
        builder.jigyo = reader.rule('parse_jigyo_heading')(heading, 1)
        for line in lines:
            builder.left_line(line, 1)
        builder.close_jigyo()
        rows = [{c: row.get(c) for c in builder.detail_cols} for row in builder.detail]
        built = migrate_rows(rows, reader.detail_metadata(builder.detail_cols, reader.DEFAULT_FUNDS))
        self.assertEqual(built.issues, [])
        amounts = {a['node_key']: a['amount_text'] for a in built.amounts if a['header_path'] not in ('予算現額', '前年度決算額')}
        return [(n['level_header'], n['code_text'], n['name_text'], n.get('department_text'), amounts.get(n['node_key']))
                for n in sorted(built.nodes, key=lambda n: (n['y0'], n['depth']))]

    def test_projects_and_items_become_nodes_without_counts_in_their_names(self):
        self.assertEqual(self.read(
            [word('（1）職員研修', 57, 100), word('3人', 200, 100), word('500,000', 0, 100, right=401)],
            [word('ア', 64, 118), word('研修委託料', 80, 118), word('2回', 200, 118), word('300,000', 0, 118, right=337)]),
            [('事業', '1', '人事管理', '職員課', '8,000,000'),
             ('内訳', '（1）', '職員研修', None, '500,000'),
             ('細目', 'ア', '研修委託料', None, '300,000')])

    def test_amount_and_name_printed_on_the_next_line_belong_to_the_item(self):
        self.assertEqual(self.read(
            [word('（1）庁舎改修工事費', 57, 100)],
            [word('（継続）', 86, 118), word('600,000', 0, 118, right=401)],
            [word('（2）委員報酬', 57, 160)],
            [word('委員', 90, 178), word('8人', 130, 178), word('72,000', 0, 178, right=401)])[1:],
            [('内訳', '（1）', '庁舎改修工事費\n（継続）', None, '600,000'),
             ('内訳', '（2）', '委員報酬', None, '72,000')])

    def test_heading_without_an_amount_is_not_an_item(self):
        self.assertEqual(self.read([word('（1）開発指導', 57, 100)]), [('事業', '1', '人事管理', '職員課', '8,000,000')])

    def test_amounts_printed_below_the_heading_return_to_it(self):
        heading = [word('11', 46, 228), word('学校施設の管理', 60, 228), word('学務課', 0, 228, right=401)]
        prose = [word('学校施設を開放した', 62, 268)]
        amounts = [word('（9,000）', 0, 268, right=505), word('8,000', 0, 268, right=583)]
        after = [word('のため', 62, 280)]
        previous = [word('<7,000>', 430, 280)]
        self.assertEqual(self.reader.rejoined([heading, prose + amounts, after + previous]),
                         [heading + amounts, previous, prose, after])
        self.assertEqual(self.reader.rejoined([heading, prose]), [heading, prose])
