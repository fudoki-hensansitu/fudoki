import unittest

from ingestion.minutes.chuo import classify

MEMBERS = {'田中広一', '田中耕太郎', '原田賢一', '青木かの'}


class ClassifyTest(unittest.TestCase):
    def test_surname_only(self):
        self.assertEqual(classify('青木委員', MEMBERS, []), ('member', '青木かの'))
        self.assertEqual(classify('田中（耕）委員', MEMBERS, []), ('member', '田中耕太郎'))
        self.assertEqual(classify('田中委員', MEMBERS, ['田中広一']), ('member', '田中広一'))
        self.assertEqual(classify('田中委員', MEMBERS, ['田中広一', '田中耕太郎']), ('member', None))

    def test_surname_that_starts_another_surname(self):
        self.assertEqual(classify('原委員', MEMBERS, ['原太郎']), ('member', '原太郎'))
        self.assertEqual(classify('原田委員', MEMBERS, ['原太郎']), ('member', '原田賢一'))


if __name__ == '__main__':
    unittest.main()
