import unittest

from ingestion.generic.layout import Band
from ingestion.generic.patterns.subject.indent import select


def band(x0: float, x1: float, header: tuple, kind: str = 'label') -> Band:
    return Band(x0, x1, 1, header, [], 90.0, 130.0, kind=kind)


class SubjectNameColumnTest(unittest.TestCase):
    def test_a_name_column_after_the_deepest_level_joins_the_subject_group(self):
        bands = [band(45.5, 60.0, ('款',)), band(60.0, 74.5, ('項',)), band(74.5, 89.1, ('目',)),
                 band(89.1, 148.5, ('項目名',)), band(148.5, 207.2, ('本年度',), 'amount')]
        selected, mode, _ = select(bands)
        self.assertEqual(mode, 'indent')
        self.assertEqual([b.header for b in selected], [('款',), ('項',), ('目',), ('項目名',)])

    def test_a_following_band_that_is_not_a_name_column_does_not_join(self):
        bands = [band(45.5, 60.0, ('款',)), band(60.0, 74.5, ('項',)), band(74.5, 89.1, ('目',)),
                 band(89.1, 148.5, ('備考',))]
        selected, _, _ = select(bands)
        self.assertEqual([b.header for b in selected], [('款',), ('項',), ('目',)])

    def test_no_following_band_keeps_the_subject_bands(self):
        bands = [band(45.5, 60.0, ('款',)), band(60.0, 74.5, ('項',)), band(74.5, 89.1, ('目',))]
        selected, _, _ = select(bands)
        self.assertEqual([b.header for b in selected], [('款',), ('項',), ('目',)])


if __name__ == '__main__':
    unittest.main()
