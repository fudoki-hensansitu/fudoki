import unittest

from ingestion.minutes.kensaku import split_label


class SplitLabelTest(unittest.TestCase):
    def test_body_without_space(self):
        self.assertEqual(split_label('○健康部長（木山弓子）私からは、'),
                         ('健康部長（木山弓子）', '私からは、', '健康部長（木山弓子）'))
        self.assertEqual(split_label('○健康部長（木山弓子）はい。'),
                         ('健康部長（木山弓子）', 'はい。', '健康部長（木山弓子）'))

    def test_body_after_space(self):
        self.assertEqual(split_label('○鈴木まさし議長　　ただいまから'), ('鈴木まさし議長', 'ただいまから', '鈴木まさし議長'))
        self.assertEqual(split_label('○総務部長（木山弓子）'), ('総務部長（木山弓子）', '', '総務部長（木山弓子）'))
        self.assertEqual(split_label('○総務部長（兼務）（木山弓子）では、'),
                         ('総務部長（兼務）（木山弓子）では、', '', '総務部長（兼務）（木山弓子）では、'))


if __name__ == '__main__':
    unittest.main()
