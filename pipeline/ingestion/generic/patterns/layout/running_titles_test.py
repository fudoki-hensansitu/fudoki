import unittest

from ingestion.generic.layout import Band, Glyph, Logical
from ingestion.generic.patterns.layout.running_titles import carried_names


def glyph(text: str, x0: float, y0: float, height: float = 8.0) -> Glyph:
    return Glyph(text, x0, y0, x0 + height * len(text), y0 + height, 1, 0.0)


class CarriedNamesTest(unittest.TestCase):
    def test_an_amount_band_with_an_empty_header_does_not_crash(self):
        subject = Band(50.0, 170.0, 1, ('款',), [90.0, 130.0], 90.0, 130.0,
                       words=[glyph('総務費', 52.0, 100.0)], kind='label')
        amount = Band(170.0, 250.0, 1, (), [170.0, 250.0], 90.0, 130.0,
                      words=[glyph('1,000', 180.0, 100.0)], kind='amount')
        logical = Logical(pages=[1], bands=[subject, amount], unit='千円', outside=[])
        self.assertEqual(carried_names(logical), [])


if __name__ == '__main__':
    unittest.main()
