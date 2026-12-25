import unittest
from types import SimpleNamespace

from ingestion.generic.layout import Band, Logical
from ingestion.generic.tree import carried_subject_row


def band(page: int, rows: list[float], top: float, bottom: float) -> Band:
    return Band(x0=0, x1=100, page=page, header=('金額',), rows=rows,
                body_top=top, body_bottom=bottom, kind='amount')


def carried(anchor: float, page: int) -> SimpleNamespace:
    return SimpleNamespace(anchor=anchor, page=page, name='市たばこ税')


def event(key: float, subject: bool) -> tuple:
    return (key, 0, SimpleNamespace(group=SimpleNamespace(subject=subject)))


class CarriedSubjectRowTest(unittest.TestCase):
    def test_the_range_is_the_page_head_to_the_first_subject_not_the_previous_page_row(self):
        logical = Logical(pages=[8], bands=[band(8, [103.6, 124.9, 157.0, 498.8, 520.2], 103.6, 520.2)],
                          unit='千円', outside=[])
        self.assertEqual(carried_subject_row(carried(515.0, 7), logical,
                                             [event(109.0, False), event(167.7, True)]),
                         (103.6, 167.7))

    def test_a_page_without_a_subject_runs_to_the_bottom_of_the_bands(self):
        logical = Logical(pages=[8], bands=[band(8, [103.6, 124.9, 157.0, 498.8, 520.2], 103.6, 520.2)],
                          unit='千円', outside=[])
        self.assertEqual(carried_subject_row(carried(515.0, 7), logical, [event(109.0, False)]),
                         (103.6, 520.2))

    def test_a_page_without_amount_bands_falls_back_to_the_subject_row(self):
        logical = Logical(pages=[8], bands=[], unit='千円', outside=[])
        self.assertEqual(carried_subject_row(carried(515.0, 7), logical, [event(109.0, False)]),
                         (511.0, 519.0))


if __name__ == '__main__':
    unittest.main()
