import unittest
import urllib.parse
from unittest import mock

from ingestion.minutes import voices
from ingestion.minutes.readers import reader
from ingestion.minutes.speakers import assign

SUGINAMI = reader('131156')
TITLE = '令和　７年１２月１２日保健福祉委員会－12月12日-01号'
LOCAL_ID = '令和7年12月12日保健福祉委員会12月12日01号'


def page(*labels: str) -> str:
    anchors = ''.join(f'<A NAME="HUID{i}"></A>{label}<br>本文です。<br>' for i, label in enumerate(labels, 1))
    return f'<TITLE>{TITLE}</TITLE>\n{anchors}'


class LabelTest(unittest.TestCase):
    def split(self, *labels: str) -> list[tuple[str, str]]:
        with mock.patch.object(SUGINAMI, '_listed', {LOCAL_ID: ('1', TITLE)}):
            meeting, speeches = SUGINAMI.parse(LOCAL_ID, page(*labels), {})
        self.assertEqual([s.speaker_kind for s in speeches], ['official'] * len(labels))
        self.assertEqual(assign(SUGINAMI.speakers, [('committee', meeting.head_roles, speeches)], []), [])
        return [(s.speaker_role, s.speaker_name) for s in speeches]

    def test_named_role(self):
        self.assertEqual(self.split('◎廣瀬　参考人　　皆様、'), [('参考人', '廣瀬')])
        self.assertEqual(self.split('◎渡辺　副区長　では、'), [('副区長', '渡辺')])
        self.assertEqual(self.split('◎廣瀬　参考人'), [('参考人', '廣瀬')])

    def test_role_only(self):
        self.assertEqual(self.split('◎都市整備部長　　では、'), [('都市整備部長', None)])


class MemberTest(unittest.TestCase):
    def parse(self, *labels: str) -> list[tuple[str, str, str | None, str]]:
        attendance = '出席委員　委員長　矢口　やすゆき<br>副委員長　山本　ひろ子<br>委員　ひわき　岳<br>'
        text = page(*labels).replace('</A>', f'</A>{attendance}<A NAME="HUID0"></A>', 1)
        with mock.patch.object(SUGINAMI, '_listed', {LOCAL_ID: ('1', TITLE)}):
            meeting, speeches = SUGINAMI.parse(LOCAL_ID, text, set())
        self.assertEqual(assign(SUGINAMI.speakers, [('committee', meeting.head_roles, speeches)], []), [])
        return [(s.speaker_label, s.speaker_kind, s.member_name, s.body) for s in speeches]

    def test_member_of_the_steering_committee_board_stays_a_member(self):
        self.assertEqual([s[:2] for s in self.parse('◎山本　理事　即日実施ということ')], [('山本理事', 'member')])

    def test_role_after_name_is_not_in_the_body(self):
        self.assertEqual(self.parse('○矢口やすゆき　委員長　　これより開会します。', '◆ひわき岳　委員　　委員長、', '○山本ひろ子　副委員長'), [
            ('矢口やすゆき委員長', 'chair', '矢口やすゆき', 'これより開会します。\n本文です。'),
            ('ひわき岳委員', 'member', 'ひわき岳', '委員長、\n本文です。'),
            ('山本ひろ子副委員長', 'chair', '山本ひろ子', '本文です。'),
        ])


class NumberTest(unittest.TestCase):
    def listed(self, *titles: str):
        source = reader('131156')
        links = ''.join(f"winopen('voiweb.exe?ACT=200&TITL_SUBT={urllib.parse.quote(t, encoding='cp932')}&HUID=0&FINO={n}&KGNO=0')"
                        for n, t in enumerate(titles, 100))
        with mock.patch.object(voices, 'http', lambda *_, **__: f'{len(titles)}件の日程がヒット{links}'):
            return source, source.list_ids(voices.current_reiwa())

    def test_meeting_keeps_its_id_when_an_earlier_one_is_inserted(self):
        inserted = '令和　７年決算特別委員会－09月17日-01号'
        before, first = self.listed(TITLE)
        after, second = self.listed('令和　７年決算特別委員会-目次', inserted, TITLE)
        self.assertEqual(first, [LOCAL_ID])
        self.assertCountEqual(second, ['令和7年決算特別委員会09月17日01号', LOCAL_ID])
        self.assertTrue(before.url(LOCAL_ID).endswith('&FINO=100'))
        self.assertTrue(after.url(LOCAL_ID).endswith('&FINO=102'))
        self.assertEqual(before.parse(LOCAL_ID, page('○委員長'), set())[0].meeting_id, after.parse(LOCAL_ID, page('○委員長'), set())[0].meeting_id)

    def test_another_meeting_is_refused(self):
        source, _ = self.listed('令和　７年決算特別委員会－09月17日-01号')
        with self.assertRaises(ValueError):
            source.parse('令和7年決算特別委員会09月17日01号', page('○委員長'), set())


if __name__ == '__main__':
    unittest.main()
