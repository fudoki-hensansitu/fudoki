import unittest

from ingestion.minutes.speakers import Speakers, assign
from ingestion.minutes.voices import CHAIR_MEMBER_OFFICIAL, Voices

SUGINAMI = Voices('131156', 'https://suginami.gijiroku.com/voices/voices/cgi/voiweb.exe',
                  Speakers(plenary=('role_paren_name',), committee=('role_paren_name', 'name_space_role', 'role_only')),
                  CHAIR_MEMBER_OFFICIAL)


def page(*labels: str) -> str:
    anchors = ''.join(f'<A NAME="HUID{i}"></A>{label}<br>本文です。<br>' for i, label in enumerate(labels, 1))
    return f'<TITLE>令和　７年１２月１２日保健福祉委員会－12月12日-01号</TITLE>\n{anchors}'


class LabelTest(unittest.TestCase):
    def split(self, *labels: str) -> list[tuple[str, str]]:
        meeting, speeches = SUGINAMI.parse('1', page(*labels), {})
        self.assertEqual([s.speaker_kind for s in speeches], ['official'] * len(labels))
        self.assertEqual(assign(SUGINAMI.speakers, [('committee', meeting.head_roles, speeches)], []), [])
        return [(s.speaker_role, s.speaker_name) for s in speeches]

    def test_named_role(self):
        self.assertEqual(self.split('◎廣瀬　参考人　　皆様、'), [('参考人', '廣瀬')])
        self.assertEqual(self.split('◎渡辺　副区長　では、'), [('副区長', '渡辺')])
        self.assertEqual(self.split('◎廣瀬　参考人'), [('参考人', '廣瀬')])

    def test_role_only(self):
        self.assertEqual(self.split('◎都市整備部長　　では、'), [('都市整備部長', None)])


if __name__ == '__main__':
    unittest.main()
