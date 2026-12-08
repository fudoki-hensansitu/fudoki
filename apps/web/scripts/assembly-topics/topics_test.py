import unittest
from datetime import date

import numpy as np

from topics import Generation, MeetingInfo, Speech, assign, chunk_rows, chunks_of, diff_rows, fiscal_year_of, flow_meetings, growth_of, minutes_row, shares_of, window_of


class ChunksTest(unittest.TestCase):
    def test_sentences_up_to_300_and_drop_short_rest(self):
        s = 'あ' * 199 + '。'
        body = s * 3 + 'い' * 30 + '。'
        out = chunks_of(body)
        self.assertEqual([(a, b) for a, b, _ in out], [(0, 400), (400, 631)])
        self.assertEqual(chunks_of('い' * 30 + '。'), [])

    def test_utf16_positions_with_astral_chars(self):
        body = '𠮷' * 100 + '。' + 'あ' * 59 + '。'
        [(a, b, text)] = chunks_of(body)
        self.assertEqual((a, b), (0, 200 + 1 + 60))
        self.assertTrue(text.startswith('𠮷'))

    def test_annotations_are_removed_only_from_text(self):
        body = '〔「異議なし」と呼ぶ者あり〕' + 'う' * 80 + '。'
        [(a, b, text)] = chunks_of(body)
        self.assertEqual((a, b), (0, len(body)))
        self.assertNotIn('〔', text)


def unit(*v):
    a = np.array(v, dtype=np.float32)
    return a / np.linalg.norm(a)


class AssignTest(unittest.TestCase):
    def test_threshold_and_margin(self):
        g = Generation(['t1', 't2'], np.stack([unit(1, 0), unit(0, 1)]))
        vectors = np.stack([unit(1, 0.1), unit(1, 1), unit(-1, 0.1)])
        out = assign(vectors, [g], min_score=0.5, min_margin=0.1)
        self.assertEqual(out[0][0], 't1')
        self.assertIsNone(out[1])
        self.assertIsNone(out[2])

    def test_later_generation_never_takes_assigned_chunks(self):
        first = Generation(['t1'], np.stack([unit(1, 0)]))
        added = Generation(['t2'], np.stack([unit(1, 0.05)]))
        vectors = np.stack([unit(1, 0.05), unit(0, 1)])
        before = assign(vectors, [first], 0.9, 0.01)
        after = assign(vectors, [first, added], 0.9, 0.01)
        self.assertEqual(before[0], after[0])
        self.assertEqual(after[0][0], 't1')
        self.assertIsNone(after[1])


class DiffTest(unittest.TestCase):
    def test_changed_and_shifted_rows(self):
        old = {('m', 1, 0): (300, 't1', 0.9), ('m', 2, 0): (300, 't1', 0.9)}
        new = {('m', 1, 0): (300, 't1', 0.9), ('m', 3, 0): (300, 't1', 0.9)}
        deletes, upserts = diff_rows(old, new)
        self.assertEqual(deletes, [('m', 2, 0)])
        self.assertEqual(upserts, [('m', 3, 0, 300, 't1', 0.9)])


class NumbersTest(unittest.TestCase):
    def test_fiscal_year(self):
        self.assertEqual(fiscal_year_of('2026-03-31'), 2025)
        self.assertEqual(fiscal_year_of('2026-04-01'), 2026)
        self.assertEqual(window_of(date(2026, 11, 30)), ([2023, 2024, 2025], 2026))

    def test_share_denominator_is_assigned_chunks_of_the_year(self):
        rows = [('a', 2024), ('a', 2024), ('b', 2024), ('a', 2025), ('b', 2022)]
        s = shares_of(rows, ([2023, 2024, 2025], 2026))
        self.assertAlmostEqual(s['a'][2024], 2 / 3)
        self.assertAlmostEqual(s['b'][2024], 1 / 3)
        self.assertEqual(s['a'][2025], 1.0)
        self.assertNotIn(2023, s['a'])
        self.assertNotIn(2022, s['b'])
        self.assertAlmostEqual(growth_of(s['a'], [2023, 2024, 2025]), 1 / 3)

    def test_flow_keeps_top_70_percent_then_newest(self):
        best = {f'm{i}': (i / 10, f'2025-0{i}-01') for i in range(1, 10)}
        self.assertEqual(flow_meetings(best), ['m9', 'm8', 'm7', 'm6', 'm5'])
        best = {'old': (0.99, '2024-01-01'), 'new': (0.1, '2025-01-01'), 'mid': (0.5, '2024-06-01')}
        self.assertEqual(flow_meetings(best), ['mid', 'old'])
        self.assertEqual(flow_meetings({'a': (0.9, '2025-01-01'), 'b': (0.9, '2025-02-01')}), ['b', 'a'])



class WebRowsTest(unittest.TestCase):

    meetings = {
        'm1': MeetingInfo('m1', '2026-06-10', '本会議', 'plenary'),
        'm2': MeetingInfo('m2', '2023-06-10', '本会議', 'plenary'),
        'm3': MeetingInfo('m3', '2026-09-01', '決算特別委員会', 'committee'),
    }
    speeches = [
        Speech('m1', 1, 'member', '青木一郎', '六番（青木一郎議員）', ''),
        Speech('m1', 2, 'chair', None, '議長', ''),
        Speech('m1', 3, 'official', None, '区長（山本泰人君）', ''),
        Speech('m1', 4, 'member', '馬場二郎', '七番（馬場二郎議員）', ''),
        Speech('m1', 5, 'member', '青木一郎', '六番（青木一郎議員）', ''),
        Speech('m2', 1, 'official', None, '教育長（古い人君）', ''),
        Speech('m3', 1, 'official', None, '平川地域振興課長', ''),
    ]

    def test_chunk_rows_copy_held_on_member_and_answer(self):
        rows = chunk_rows(self.meetings, self.speeches, [('m1', 1, 0, 300, 'x:t001', 0.912345), ('m1', 4, 0, 300, 'x:t002', 0.9)])
        self.assertEqual(rows[('m1', 1, 0)], (300, 'x:t001', 0.9123, '2026-06-10', '青木一郎', 3))
        self.assertEqual(rows[('m1', 4, 0)], (300, 'x:t002', 0.9, '2026-06-10', '馬場二郎', None))

    def test_minutes_row_starts_at_first_meeting(self):
        self.assertEqual(minutes_row(self.meetings), ('2023-06-10',))

if __name__ == '__main__':
    unittest.main()
