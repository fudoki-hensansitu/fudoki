"""VOICES の会議録の、印字と本文の切り方。印字は杉並・世田谷の会議録で見た形（2026-12-04）。"""
import unittest

from assembly.speakers import Speakers, assign
from assembly.voices import CHAIR_MEMBER_OFFICIAL, Voices

SUGINAMI = Voices('131156', 'https://suginami.gijiroku.com/voices/voices/cgi/voiweb.exe',
                  Speakers(plenary=('role_paren_name',), committee=('role_paren_name', 'name_space_role', 'role_only')),
                  CHAIR_MEMBER_OFFICIAL)


def page(*labels: str) -> str:
    """HUID の錨ごとに1つの発言。渡した文字列が印字（と本文）の1行目で、本文は次の行にも続く。"""
    anchors = ''.join(f'<A NAME="HUID{i}"></A>{label}<br>本文です。<br>' for i, label in enumerate(labels, 1))
    return f'<TITLE>令和　７年１２月１２日保健福祉委員会－12月12日-01号</TITLE>\n{anchors}'


class LabelTest(unittest.TestCase):
    def split(self, *labels: str) -> list[tuple[str, str]]:
        meeting, speeches = SUGINAMI.parse('1', page(*labels), {})
        self.assertEqual([s.speaker_kind for s in speeches], ['official'] * len(labels))
        self.assertEqual(assign(SUGINAMI.speakers, [('committee', meeting.head_roles, speeches)], []), [])
        return [(s.speaker_role, s.speaker_name) for s in speeches]

    def test_named_role(self):
        # 印字と本文の間の全角の空白は2つ（空の欄が挟まる）が既定
        self.assertEqual(self.split('◎廣瀬　参考人　　皆様、'), [('参考人', '廣瀬')])
        # 1つでも同じ
        self.assertEqual(self.split('◎渡辺　副区長　では、'), [('副区長', '渡辺')])
        # 本文が次の行から始まるときも名前と役職を分ける
        self.assertEqual(self.split('◎廣瀬　参考人'), [('参考人', '廣瀬')])

    def test_role_only(self):
        self.assertEqual(self.split('◎都市整備部長　　では、'), [('都市整備部長', None)])


if __name__ == '__main__':
    unittest.main()
