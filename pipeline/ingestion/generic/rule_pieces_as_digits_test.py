import unittest

from ingestion.generic.patterns import building
from ingestion.generic.patterns.quirks import rule_pieces_as_digits

CUTS = [84.0, 142.0, 201.0, 260.0]


def region(ident: str, text: str, box: list[float]) -> dict:
    return {'id': ident, 'kind': 'region', 'parent_id': None, 'raw_text': text, 'bbox_pdf_pt': box}


def dropped(*observations: dict) -> set[str]:
    with building({'quirks': {'rule_pieces_as_digits': {'digit_separators': True}}}):
        return rule_pieces_as_digits.pieces({'regions': [{'observations': list(observations)}]}, CUTS)


class DigitSeparatorsTest(unittest.TestCase):

    def test_a_dash_between_digit_places_is_not_an_amount(self):
        self.assertEqual(dropped(region('dash', '1', [162, 385, 165, 393]), region('speck', 'm', [247, 629, 249, 632.4])),
                         {'dash', 'speck'})

    def test_a_printed_amount_at_the_right_edge_stays(self):
        self.assertEqual(dropped(region('one', '1', [196, 138, 200, 146]), region('zero', '0', [255, 138, 259, 146]),
                                 region('two digits', '18', [255, 200, 259, 208])), set())

    def test_one_digit_read_twice_is_read_once(self):
        self.assertEqual(dropped(region('first', '0', [255.4, 285.1, 261.4, 293.5]),
                                 region('second', '0', [255.1, 284.7, 261.1, 293.3])), {'second'})


if __name__ == '__main__':
    unittest.main()
