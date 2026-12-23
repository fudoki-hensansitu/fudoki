import unittest

from ingestion.minutes.kensaku import classify, split_label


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


class FullNameLabelTest(unittest.TestCase):
    def test_attendance_runs_on(self):
        for label, attendance, kind, name in (
            ('くろだあいこ委員', '委員長中塚さちよ副委員長おぎのけんじ委員くろだあいこ石川ナオミ河野俊弘事務局職員議事担当係長岡本俊彦', 'member', 'くろだあいこ'),
            ('河村みどり委員長', '委員長河村みどり前委員長中里光夫', 'chair', '河村みどり'),
            ('（むらまつ勝康委員）', '委員大高拓委員むらまつ勝康欠席委員なし', 'member', 'むらまつ勝康'),
            ('（小山たつや会長）', '会長小山たつや副分科会長梅沢とよかず', 'chair', '小山たつや'),
        ):
            with self.subTest(label):
                self.assertEqual(classify(label, attendance), (kind, name))

    def test_subcommittee_number(self):
        attendance = '第１分科会長大森ゆきこ第２副分科会長安西まさのぶ大森ゆきこ第１分科会長'
        self.assertEqual(classify('（大森ゆきこ第１分科会長）', attendance)[1], '大森ゆきこ')
        self.assertEqual(classify('（安西まさのぶ第２副分科会長）', attendance)[1], '安西まさのぶ')

    def test_not_in_attendance(self):
        self.assertEqual(classify('くろだあいこ委員', '委員長中塚さちよ'), ('member', None))


if __name__ == '__main__':
    unittest.main()
