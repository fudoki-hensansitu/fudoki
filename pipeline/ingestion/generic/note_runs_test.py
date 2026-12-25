import unittest

from ingestion.generic.layout import Band, Glyph
from ingestion.generic.tree import Group, Item, apply_layout


def glyph(text: str, x0: float, y0: float, height: float = 8.0) -> Glyph:
    return Glyph(text, x0, y0, x0 + height * len(text), y0 + height, 1, 0.0)


def item(name: str, y0: float, indent: float = 70.0, amount: bool = False) -> Item:
    group = Group([Band(50.0, 300.0, 1, ('説明',), [90.0, 130.0], 90.0, 130.0, words=[], kind='label')],
                  '説明', False)
    amounts = [('説明', [glyph('1,960', 260.0, y0, 4.0)])] if amount else []
    return Item(group, 1, [[glyph(name, 60.0, y0)]], None, name, indent, amounts=amounts)


SETTINGS = {'note_kinds': {'（特定財源の内訳）': '財源内訳'},
            'note_runs': {'（特定財源の説明）': '財源内訳'}}


def spreads(calls):
    state: dict = {}
    out = []
    starts: tuple[float, ...] = ()
    for items, next_starts in calls:
        if (state.get('subject') or 0) != len(starts):
            state['kind'] = None
        state['subject'] = None
        out.append(apply_layout(items, SETTINGS, set(), next_starts, run_state=state))
        starts = next_starts
    return out


class NoteRunAcrossSubjectsTest(unittest.TestCase):
    def test_a_run_stops_when_the_subject_changes(self):
        head = item('（特定財源の説明）', 130.0, indent=60.0)
        funding = item('○○○負担金', 154.0, amount=True)
        project = item('○事業費', 210.0, amount=True)
        [result] = spreads([([head, funding, project], (120.0, 200.0))])
        self.assertEqual([i.role for i in result], ['annotation', 'annotation', 'node'])
        self.assertEqual([i.hint for i in result], ['財源内訳', '財源内訳', None])

    def test_a_run_carries_only_before_the_first_subject_of_the_next_spread(self):
        head = item('（特定財源の説明）', 210.0, indent=60.0)
        funding = item('○○○負担金', 234.0, amount=True)
        carried = item('○○○補助金', 150.0, amount=True)
        project = item('○事業費', 310.0, amount=True)
        _, second = spreads([([head, funding], (120.0, 200.0)),
                             ([carried, project], (300.0,))])
        self.assertEqual([i.role for i in second], ['annotation', 'node'])

    def test_a_run_ends_when_its_subject_is_not_the_last_of_the_spread(self):
        head = item('（特定財源の説明）', 130.0, indent=60.0)
        funding = item('○○○負担金', 154.0, amount=True)
        project = item('○事業費', 150.0, amount=True)
        _, second = spreads([([head, funding], (120.0, 200.0)),
                             ([project], (300.0,))])
        self.assertEqual([i.role for i in second], ['node'])

    def test_a_note_heading_ends_the_run(self):
        head = item('（特定財源の説明）', 130.0, indent=60.0)
        funding = item('○○○負担金', 154.0, amount=True)
        heading = item('（特定財源の内訳）', 178.0, indent=60.0)
        project = item('○事業費', 202.0, amount=True)
        [result] = spreads([([head, funding, heading, project], (120.0, 200.0))])
        self.assertEqual([i.role for i in result], ['annotation', 'annotation', 'annotation', 'node'])


if __name__ == '__main__':
    unittest.main()
