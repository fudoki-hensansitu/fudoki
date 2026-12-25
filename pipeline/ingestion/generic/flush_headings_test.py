import unittest
from types import SimpleNamespace

from ingestion.generic.patterns.quirks.flush_headings import declared


class HeadingBesideItsSubject(unittest.TestCase):
    def item(self):
        return SimpleNamespace(lines=[[SimpleNamespace(page=343, y0=168.5)]], code=None)

    def test_only_a_heading_declared_beside_its_subject_opens_with_an_empty_number(self):
        plain, beside, other = self.item(), self.item(), self.item()
        head = {'page': 343, 'y': 168.5, 'reason': '目と同じ高さの見出し。'}
        self.assertTrue(declared(plain, [head]))
        self.assertIsNone(plain.code)
        self.assertTrue(declared(beside, [{**head, 'beside_subject': True}]))
        self.assertEqual(beside.code, '')
        self.assertFalse(declared(other, [{**head, 'y': 200, 'beside_subject': True}]))
        self.assertIsNone(other.code)


if __name__ == '__main__':
    unittest.main()
