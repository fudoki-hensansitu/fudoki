import unittest

from ingestion.generic.patterns.quirks.codeless_titles import declared


class DeclaredTitles(unittest.TestCase):
    def test_only_a_declared_line_becomes_a_title(self):
        entries = [(('項', '1', '使用料'), '1項使用料', [], False), (None, '国庫補助金', [], False), (None, '住宅管理', [], False)]
        self.assertEqual(declared(entries, [{'level': '項', 'name': '国庫補助金'}]),
                         [('項', '1', '使用料'), ('項', '', '国庫補助金'), None])


if __name__ == '__main__':
    unittest.main()
