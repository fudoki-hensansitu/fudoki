import unittest

from ingestion.minutes.common import member_id


class MemberIdTest(unittest.TestCase):
    def test_member_id_is_uuid5_of_code_and_name(self):
        self.assertEqual(member_id('131024', '青木一郎'), '7f105b4b-95a3-53f4-a208-13d9b1094e65')
        self.assertNotEqual(member_id('131016', '青木一郎'), member_id('131024', '青木一郎'))


if __name__ == '__main__':
    unittest.main()
