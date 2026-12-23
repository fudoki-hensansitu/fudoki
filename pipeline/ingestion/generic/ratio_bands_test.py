import unittest

from ingestion.generic.layout import Band, Glyph, classify
from ingestion.generic.observe import Page
from ingestion.generic.patterns import building
from ingestion.generic.patterns.quirks import ratio_bands


def glyph(text: str, x0: float, y0: float) -> Glyph:
    return Glyph(text, x0, y0, x0 + 8.0 * len(text), y0 + 8.0, 1, 0.0)


def band(x0: float, header: tuple[str, ...], texts: list[str]) -> Band:
    words = [glyph(text, x0 + 2.0, 100.0 + 17.0 * index) for index, text in enumerate(texts)]
    return Band(x0, x0 + 50.0, 1, header, [100.0 + 17.0 * index for index in range(len(texts))],
                100.0, 100.0 + 17.0 * len(texts), words=words)


class RatioBandsTest(unittest.TestCase):
    def test_a_band_of_decimal_rates_is_a_ratio_band(self):
        self.assertTrue(ratio_bands.is_ratio(band(245.0, ('令和6年度A',), ['0.5', '18.0', '34.1', '100.0'])))

    def test_a_band_of_grouped_amounts_is_not_a_ratio_band(self):
        self.assertFalse(ratio_bands.is_ratio(band(192.0, ('令和6年度A',), ['357,413,707', '14,034,156,856', '0'])))

    def test_a_band_without_digits_is_not_a_ratio_band(self):
        self.assertFalse(ratio_bands.is_ratio(band(165.0, ('款',), [])))

    def test_a_band_mixing_a_rate_with_an_amount_is_not_a_ratio_band(self):
        self.assertFalse(ratio_bands.is_ratio(band(245.0, ('令和6年度A',), ['100.0', '1,000'])))

    def test_classify_keeps_the_amount_band_and_excludes_the_ratio_band_sharing_its_header(self):
        amounts = band(192.0, ('令和6年度A',), ['357,413,707', '14,034,156,856', '0'])
        ratios = band(245.0, ('令和6年度A',), ['0.5', '18.0', '100.0'])
        page = Page(23, 600.0, 850.0, [], [])
        with building({'quirks': {'ratio_bands': True}}):
            classify([(page, [amounts, ratios], [])], {'令和6年度A': {'heading': '決算額'}})
        self.assertEqual(amounts.kind, 'amount')
        self.assertEqual(amounts.header, ('決算額',))
        self.assertIsNone(ratios.kind)
        self.assertEqual(ratios.excluded, {'kind': '数量表', 'reason': ratio_bands.REASON})


if __name__ == '__main__':
    unittest.main()
