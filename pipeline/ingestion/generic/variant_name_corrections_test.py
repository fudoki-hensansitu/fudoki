import unittest

from ingestion.generic.convert import correct_names
from ingestion.generic.scan import apply_name_corrections, apply_variant_chars


def node(page: int, code: str | None, name: str, y0: float = 100.0) -> dict:
    return {'physical_page': page, 'code_text': code, 'name_text': name, 'y0': y0}


def observation(text: str) -> dict:
    return {'pages': [{'page_number': 3, 'engine': 'paddle',
                       'regions': [{'observations': [{'id': 'p3:r1', 'raw_text': text}]}]}]}


class NodeNameCorrectionTest(unittest.TestCase):
    def test_a_rule_the_variant_table_now_covers_passes_beside_correct_nodes(self):
        rule = {'id': 'p9-14', 'page': 9, 'code': '14', 'observed_name': '工事請负費', 'corrected_name': '工事請負費'}
        nodes = [node(9, '14', '工事請負費', 10.0), node(9, '14', '工事請負費', 80.0)]
        self.assertEqual(len(correct_names(nodes, [rule])), 1)

    def test_a_rule_with_another_misread_finds_the_node_after_variants(self):
        rule = {'id': 'p9-y1', 'page': 9, 'code': None, 'y': 100.0, 'observed_name': '掲示板揭示入カ', 'corrected_name': '掲示板掲示入力'}
        nodes = [node(9, None, '掲示板掲示入カ')]
        correct_names(nodes, [rule])
        self.assertEqual(nodes[0]['name_text'], '掲示板掲示入力')

    def test_a_rule_still_finds_the_raw_misread(self):
        rule = {'id': 'p9-14', 'page': 9, 'code': '14', 'observed_name': '工事請负費', 'corrected_name': '工事請負費'}
        nodes = [node(9, '14', '工事請负費', 10.0), node(9, '14', '工事請負費', 80.0)]
        correct_names(nodes, [rule])
        self.assertEqual([n['name_text'] for n in nodes], ['工事請負費', '工事請負費'])

    def test_a_rule_names_a_node_that_has_no_name(self):
        rule = {'id': 'p9-13', 'page': 9, 'code': '13', 'observed_name': None, 'corrected_name': '使用料及び賃借料'}
        nodes = [node(9, '13', None)]
        correct_names(nodes, [rule])
        self.assertEqual(nodes[0]['name_text'], '使用料及び賃借料')

    def test_a_rule_that_matches_nothing_stops(self):
        rule = {'id': 'p9-14', 'page': 9, 'code': '14', 'observed_name': '備品購人費', 'corrected_name': '備品購入費'}
        with self.assertRaises(ValueError):
            correct_names([node(9, '14', '別の名前')], [rule])

    def test_a_rule_finds_a_node_joined_with_its_wrapped_continuation(self):
        rule = {'id': 'p65-y399', 'page': 65, 'code': '18', 'y': 398.6,
                'observed_name': '負担金、補助及U', 'corrected_name': '負担金、補助及び交付金'}
        nodes = [node(65, '18', '負担金、補助及U交付金', 398.6)]
        correct_names(nodes, [rule])
        self.assertEqual(nodes[0]['name_text'], '負担金、補助及び交付金')

    def test_a_joined_node_whose_continuation_is_not_in_the_correction_stops(self):
        rule = {'id': 'p65-y399', 'page': 65, 'code': '18', 'y': 398.6,
                'observed_name': '負担金、補助及U', 'corrected_name': '負担金、補助及び交付金'}
        with self.assertRaises(ValueError):
            correct_names([node(65, '18', '負担金、補助及U償還金', 398.6)], [rule])


class ObservationNameCorrectionTest(unittest.TestCase):
    def rule(self) -> dict:
        return {'id': 'p3-sai', 'page': 3, 'observation_id': 'p3:r1', 'observed_name': '歲入歳出外現金利子',
                'corrected_name': '歳入歳出外現金利子'}

    def test_a_rule_matches_the_text_before_variants(self):
        result = apply_name_corrections(observation('歲入歳出外現金利子'), [self.rule()])
        self.assertEqual(result['pages'][0]['regions'][0]['observations'][0]['raw_text'], '歳入歳出外現金利子')

    def test_a_rule_matches_the_text_after_variants(self):
        replaced, _ = apply_variant_chars(observation('歲入歳出外現金利子'))
        result = apply_name_corrections(replaced, [self.rule()])
        self.assertEqual(result['pages'][0]['regions'][0]['observations'][0]['raw_text'], '歳入歳出外現金利子')

    def test_a_rule_that_matches_no_text_stops(self):
        with self.assertRaises(ValueError):
            apply_name_corrections(observation('別の名前'), [self.rule()])


if __name__ == '__main__':
    unittest.main()
