"""kensakusystem.jp の会議録の、印字と本文の切り方。印字は豊島の会議録で見た形（2026-12-04）。"""
import unittest

from assembly.kensaku import split_label


class SplitLabelTest(unittest.TestCase):
    def test_body_without_space(self):
        # 印字と本文の間に空白が無い（豊島「○健康部長（木山弓子）私からは、」）
        self.assertEqual(split_label('○健康部長（木山弓子）私からは、'),
                         ('健康部長（木山弓子）', '私からは、', '健康部長（木山弓子）'))
        # 本文が短くても同じ形として分ける
        self.assertEqual(split_label('○健康部長（木山弓子）はい。'),
                         ('健康部長（木山弓子）', 'はい。', '健康部長（木山弓子）'))

    def test_body_after_space(self):
        self.assertEqual(split_label('○鈴木まさし議長　　ただいまから'), ('鈴木まさし議長', 'ただいまから', '鈴木まさし議長'))
        # 本文が無ければ印字だけ
        self.assertEqual(split_label('○総務部長（木山弓子）'), ('総務部長（木山弓子）', '', '総務部長（木山弓子）'))
        # 括弧が続くときは、括弧の後ろを本文にしない（分けずに止める）
        self.assertEqual(split_label('○総務部長（兼務）（木山弓子）では、'),
                         ('総務部長（兼務）（木山弓子）では、', '', '総務部長（兼務）（木山弓子）では、'))


if __name__ == '__main__':
    unittest.main()
