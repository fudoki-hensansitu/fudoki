import unittest
from pathlib import Path
from types import SimpleNamespace

from ingestion.generic.observe import Word, covered_by_notes, observe
from ingestion.generic.tree import ABOLISHED, Item, repeats


def note(contents: str, x0: float, top: float, x1: float, bottom: float, fill=(1, 1, 1), subtype="/'FreeText'") -> dict:
    return {'x0': x0, 'top': top, 'x1': x1, 'bottom': bottom, 'contents': contents,
            'data': {'Subtype': subtype, 'C': list(fill), 'F': 4}}


def stamp(x0: float, top: float, x1: float, bottom: float) -> dict:
    return {'x0': x0, 'top': top, 'x1': x1, 'bottom': bottom, 'contents': None,
            'data': {'Subtype': "/'Stamp'", 'C': [1, 0, 0], 'F': 4}}


def declared(box: list, text: str) -> list:
    return [{'id': 'p1-stamp-1', 'page': 1, 'box': box, 'text': text, 'reason': 'x'}]


class CoveredByNotesTest(unittest.TestCase):
    def test_a_note_reads_in_place_of_the_number_it_covers(self):
        words = [Word('10', 52.0, 195.5, 60.0, 203.5), Word('環境性能割交付金', 68.5, 195.5, 132.5, 203.5),
                 Word('8', 58.25, 195.75, 62.25, 203.75)]
        page = SimpleNamespace(annots=[note('8', 52.25, 193.75, 64.25, 213.75)])
        self.assertEqual(covered_by_notes(page, words),
                         [Word('環境性能割交付金', 68.5, 195.5, 132.5, 203.5), Word('8', 56.0, 195.5, 60.0, 203.5)])

    def test_a_note_over_nothing_printed_is_not_read(self):
        words = [Word('の', 406.5, 34.6, 415.5, 43.6), Word('8', 415.8, 33.2, 419.8, 41.2)]
        page = SimpleNamespace(annots=[note('8', 413.8, 31.2, 428.8, 44.2)])
        self.assertEqual(covered_by_notes(page, words), [Word('の', 406.5, 34.6, 415.5, 43.6)])

    def test_a_note_of_several_words_reads_as_those_words(self):
        words = [Word('1,234', 200.0, 195.0, 230.0, 203.0), Word('1,200', 198.0, 195.0, 220.0, 203.0),
                 Word('千円', 222.0, 195.0, 232.0, 203.0)]
        page = SimpleNamespace(annots=[note('1,200 千円', 196.0, 193.0, 242.0, 205.0)])
        self.assertEqual([w.text for w in covered_by_notes(page, words)], ['1,200', '千円'])

    def test_a_note_over_part_of_a_word_stops_the_reading(self):
        words = [Word('6総務費', 52.0, 195.0, 100.0, 203.0), Word('5', 53.0, 195.0, 57.0, 203.0)]
        page = SimpleNamespace(annots=[note('5', 50.0, 193.0, 62.0, 205.0)])
        with self.assertRaises(ValueError):
            covered_by_notes(page, words)

    def test_a_note_over_the_code_joined_to_a_name_takes_the_code_s_place(self):
        text = '3環境性能割'
        edges = [52.0, 56.0, 64.0, 72.0, 80.0, 88.0, 96.0]
        chars = [{'text': c, 'x0': edges[i], 'x1': edges[i + 1], 'top': 195.0, 'bottom': 203.0} for i, c in enumerate(text)]
        words = [Word(text, 52.0, 195.0, 96.0, 203.0), Word('1', 53.0, 195.0, 57.0, 203.0)]
        page = SimpleNamespace(annots=[note('1', 50.0, 193.0, 58.0, 205.0)], chars=chars)
        self.assertEqual(covered_by_notes(page, words),
                         [Word('環境性能割', 56.0, 195.0, 96.0, 203.0), Word('1', 52.0, 195.0, 56.0, 203.0)])

    def test_a_note_whose_text_is_not_read_stops_the_reading(self):
        words = [Word('6', 55.9, 474.6, 59.9, 482.6)]
        page = SimpleNamespace(annots=[note('5', 53.8, 472.7, 68.8, 485.7)])
        with self.assertRaises(ValueError):
            covered_by_notes(page, words)

    def test_a_page_whose_media_box_does_not_start_at_zero(self):
        words = [Word('6', 100.0, 92.8, 105.6, 102.1), Word('5', 100.0, 93.8, 105.6, 103.1)]
        page = SimpleNamespace(bbox=(50, -50, 650, 350), annots=[note('5', 148.0, 39.0, 157.0, 53.0)])
        self.assertEqual([w.text for w in covered_by_notes(page, words)], ['5'])

    def test_other_annotations_hide_nothing(self):
        words = [Word('6', 55.9, 474.6, 59.9, 482.6)]
        page = SimpleNamespace(annots=[note('', 53.8, 472.7, 68.8, 485.7, fill=(1, 1, 0)),
                                       note('', 53.8, 472.7, 68.8, 485.7, subtype="/'Link'")])
        self.assertEqual(covered_by_notes(page, words), words)


class StampedNotesTest(unittest.TestCase):
    def test_an_undeclared_stamp_changes_nothing(self):
        words = [Word('事業費', 100.0, 726.0, 150.0, 736.0)]
        page = SimpleNamespace(annots=[stamp(200.0, 726.0, 240.0, 736.0)])
        self.assertEqual(covered_by_notes(page, words), words)

    def test_a_declared_stamp_note_reads_its_amount(self):
        words = [Word('事業費', 100.0, 726.0, 150.0, 736.0)]
        page = SimpleNamespace(annots=[stamp(200.0, 726.0, 240.0, 736.0)])
        self.assertEqual(covered_by_notes(page, words, declared([200.0, 726.0, 240.0, 736.0], '117,064')),
                         [Word('事業費', 100.0, 726.0, 150.0, 736.0), Word('117,064', 200.0, 726.0, 240.0, 736.0)])

    def test_a_declared_stamp_note_without_a_stamp_stops_the_reading(self):
        words = [Word('事業費', 100.0, 726.0, 150.0, 736.0)]
        page = SimpleNamespace(annots=[stamp(300.0, 726.0, 340.0, 736.0)])
        with self.assertRaises(ValueError):
            covered_by_notes(page, words, declared([200.0, 726.0, 240.0, 736.0], '117,064'))

    def test_a_declared_stamp_note_shifted_within_its_stamp_reads(self):
        words = [Word('事業費', 100.0, 726.0, 150.0, 736.0)]
        page = SimpleNamespace(annots=[stamp(200.0, 721.8, 240.0, 734.3)])
        self.assertEqual(covered_by_notes(page, words, declared([200.0, 726.0, 240.0, 736.0], '117,064')),
                         [Word('事業費', 100.0, 726.0, 150.0, 736.0), Word('117,064', 200.0, 726.0, 240.0, 736.0)])

    def test_a_declared_stamp_note_over_a_wide_stamp_stops_the_reading(self):
        words = [Word('事業費', 100.0, 726.0, 150.0, 736.0)]
        page = SimpleNamespace(annots=[stamp(100.0, 726.0, 340.0, 736.0)])
        with self.assertRaises(ValueError):
            covered_by_notes(page, words, declared([200.0, 726.0, 240.0, 736.0], '117,064'))

    def test_a_stamp_note_already_read_is_not_read_twice(self):
        words = [Word('117,064', 200.0, 726.0, 240.0, 736.0)]
        page = SimpleNamespace(annots=[stamp(200.0, 726.0, 240.0, 736.0)])
        self.assertEqual(covered_by_notes(page, words, declared([200.0, 726.0, 240.0, 736.0], '117,064')), words)

    def test_a_stamp_note_over_different_printed_text_stops_the_reading(self):
        words = [Word('57,860,000', 200.0, 726.0, 240.0, 736.0)]
        page = SimpleNamespace(annots=[stamp(200.0, 726.0, 240.0, 736.0)])
        with self.assertRaises(ValueError):
            covered_by_notes(page, words, declared([200.0, 726.0, 240.0, 736.0], '117,064'))

    def test_a_declared_stamp_note_on_a_page_outside_the_observed_pages_stops_the_reading(self):
        note = [{'id': 'p2-stamp-1', 'page': 2, 'box': [200.0, 726.0, 240.0, 736.0],
                 'text': '117,064', 'reason': 'x'}]
        with self.assertRaisesRegex(ValueError, 'matched no page'):
            observe(Path('no-such.pdf'), [1], stamped_notes=note)


class AbolishedLinesTest(unittest.TestCase):
    def test_two_dropped_lines_are_two_items(self):
        group = SimpleNamespace()
        first = Item(group, 339, [], None, '(廃項整理)', 0)
        second = Item(group, 339, [], None, '(廃項整理)', 0)
        self.assertFalse(repeats(first, second))
        self.assertEqual(ABOLISHED.fullmatch('(廃目整理)').group(1), '目')


if __name__ == '__main__':
    unittest.main()
