import unittest

from ingestion.minutes.common import Speech
from ingestion.minutes.speakers import Speakers, assign, head_roles, split


def official(label: str, printed: str = '') -> Speech:
    return Speech('131024:x', 1, label, 'official', None, '', printed or label)


class SplitTest(unittest.TestCase):
    def test_role_paren_name(self):
        rules = ('role_paren_name',)
        self.assertEqual(split('区長（山本泰人君）', '', rules, frozenset()), ('role_paren_name', '区長', '山本泰人'))
        self.assertEqual(split('副区長（渡辺）', '', rules, frozenset()), ('role_paren_name', '副区長', '渡辺'))
        self.assertEqual(split('福祉課長（保育園園長兼務）（田島孝二君）', '', rules, frozenset()),
                         ('role_paren_name', '福祉課長（保育園園長兼務）', '田島孝二'))
        self.assertIsNone(split('都市計画課長（参事）', '', rules, frozenset()))

    def test_name_space_role(self):
        self.assertEqual(split('山戸保健福祉政策部長', '山戸　保健福祉政策部長', ('name_space_role',), frozenset()),
                         ('name_space_role', '保健福祉政策部長', '山戸'))

    def test_name_role_takes_longest_role(self):
        roles = frozenset({'区長', '副区長', '財政課長', '課長', '都市計画課長'})
        rules = ('name_role',)
        self.assertEqual(split('荒牧広志副区長', '', rules, roles), ('name_role', '副区長', '荒牧広志'))
        self.assertEqual(split('青木財政課長', '', rules, roles), ('name_role', '財政課長', '青木'))
        self.assertEqual(split('川島都市計画課長（参事）', '', rules, roles), ('name_role', '都市計画課長（参事）', '川島'))
        self.assertEqual(split('川島都市計画課長（参事）', '', rules, frozenset({'課長', '都市計画課長（参事）'})),
                         ('name_role', '都市計画課長（参事）', '川島'))
        label = '登り副参事（計画・特命担当）（シティプロモーション推進課長）'
        self.assertIsNone(split(label, '', rules, frozenset({'副参事'})))
        role = label.removeprefix('登り')
        self.assertEqual(split(label, '', rules, frozenset({'副参事', role})), ('name_role', role, '登り'))
        self.assertIsNone(split('松下区議会事務局長', '', rules, frozenset({'局長'})))
        self.assertEqual(split('（青木克德区長）', '', rules, roles), ('name_role', '区長', '青木克德'))
        self.assertIsNone(split('斎藤企画経営部長', '', rules, roles))

    def test_role_only(self):
        self.assertEqual(split('（財政課長）', '', ('role_only',), frozenset()), ('role_only', '財政課長', None))
        self.assertEqual(split('都市整備部参事［道路担当］', '', ('role_only',), frozenset()), ('role_only', '都市整備部参事［道路担当］', None))
        self.assertEqual(split('（総務部副参事）（法規担当）', '', ('role_only',), frozenset()), ('role_only', '総務部副参事（法規担当）', None))
        self.assertEqual(split('（小林副区長）', '', ('role_only',), frozenset()), ('role_only', '副区長', '小林'))
        self.assertEqual(split('（副区長）', '', ('role_only',), frozenset()), ('role_only', '副区長', None))
        self.assertIsNone(split('廣瀬', '', ('role_only',), frozenset()))

    def test_rules_in_order(self):
        rules = ('role_paren_name', 'role_only')
        self.assertEqual(split('区長（岸本聡子）', '', rules, frozenset()), ('role_paren_name', '区長', '岸本聡子'))
        self.assertEqual(split('都市整備部長', '', rules, frozenset()), ('role_only', '都市整備部長', None))


class SeatTest(unittest.TestCase):
    def unmatched(self, *labels: str) -> list[str]:
        speeches = [Speech('x', i, label, 'member', label, '') for i, label in enumerate(labels, 1)]
        return [s.speaker_label for s in assign(Speakers((), ()), [('committee', set(), speeches)], [])]

    def test_member_without_a_printed_seat_is_unmatched(self):
        self.assertEqual(self.unmatched('矢口やすゆき', '長谷川太郎'), ['矢口やすゆき', '長谷川太郎'])

    def test_printed_seats(self):
        self.assertEqual(self.unmatched('太田委員長', '３番（石野美由紀君）', '議長（木梨もりよし議員）', '（沼田たか子理事）', '議長'), [])


class HeadRolesTest(unittest.TestCase):
    def test_role_then_name(self):
        lines = ['出席説明員', '　区長　　　　　　山本　泰人君', '│副区長　荒牧広志│教育長　鈴木　一郎│']
        self.assertEqual(head_roles(lines), {'区長', '副区長', '教育長'})

    def test_name_then_role_has_no_boundary(self):
        self.assertEqual(head_roles(['山本区長', '説明のため出席した者']), set())


class AssignTest(unittest.TestCase):
    def test_vocabulary_from_bounded_rules_of_other_meetings(self):
        speakers = Speakers(plenary=('name_role',), committee=('role_only',))
        plenary = [official('（青木克德区長）')]
        committee = [official('（区長）'), official('（財政課長）')]
        unmatched = assign(speakers, [('plenary', set(), plenary), ('committee', set(), committee)], [])
        self.assertEqual(unmatched, [])
        self.assertEqual((plenary[0].speaker_role, plenary[0].speaker_name), ('区長', '青木克德'))
        self.assertEqual((committee[1].speaker_role, committee[1].speaker_name), ('財政課長', None))

    def test_head_and_known_roles(self):
        speakers = Speakers(plenary=('role_paren_name',), committee=('name_role',))
        committee = [official('田中副区長'), official('平川地域振興課長')]
        unmatched = assign(speakers, [('plenary', {'副区長'}, []), ('committee', set(), committee)], ['地域振興課長'])
        self.assertEqual(unmatched, [])
        self.assertEqual([(s.speaker_role, s.speaker_name) for s in committee], [('副区長', '田中'), ('地域振興課長', '平川')])

    def test_bare_role_in_name_role(self):
        speakers = Speakers(plenary=('role_paren_name',), committee=('name_role',), roles=('防災危機管理課長',))
        plenary = [official('環境清掃部長（山田太郎）')]
        committee = [official('環境清掃部長'), official('小嶋防災危機管理課長')]
        meetings = [('plenary', set(), plenary), ('committee', {'小嶋防災危機管理課長'}, committee)]
        self.assertEqual(assign(speakers, meetings, []), [])
        self.assertEqual([(s.speaker_role, s.speaker_name) for s in committee], [('環境清掃部長', None), ('防災危機管理課長', '小嶋')])

    def test_unmatched_and_non_official(self):
        speakers = Speakers(plenary=('name_role',), committee=('name_role',), roles=('区長',))
        member = Speech('131105:x', 2, '鈴木委員', 'member', '鈴木一郎', '', '鈴木委員')
        speeches = [official('青木英二区長'), official('斎藤企画経営部長'), member]
        unmatched = assign(speakers, [('plenary', set(), speeches)], [])
        self.assertEqual([s.speaker_label for s in unmatched], ['斎藤企画経営部長'])
        self.assertEqual((speeches[0].speaker_role, speeches[0].speaker_name), ('区長', '青木英二'))
        self.assertIsNone(member.speaker_role)

    def test_unknown_rule(self):
        with self.assertRaises(ValueError):
            Speakers(plenary=('nope',), committee=())


if __name__ == '__main__':
    unittest.main()
