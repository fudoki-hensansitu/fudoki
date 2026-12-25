import json
import unittest
from unittest.mock import patch

from ingestion import archive


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        self.stored: dict[str, bytes] = {}
        self.uploaded: list[str] = []

        def upload(key: str, data: bytes) -> None:
            self.uploaded.append(key)
            self.stored[key] = data

        self.enterContext(patch.object(archive, 'upload', side_effect=upload))
        self.enterContext(patch.object(archive, 'download', side_effect=self.stored.get))

    def test_equal_sets_are_one_object_and_the_index_comes_last(self):
        archive.put('a', {'one': b'first', 'two': b'second'})
        self.assertEqual(self.uploaded[-1], archive.index_key('a'))
        archive.put('b', {'two': b'second', 'one': b'first'})
        self.assertEqual(sum(key.startswith(archive.OBJECTS) for key in self.stored), 1)
        self.assertEqual(archive.get('a'), {'one': b'first', 'two': b'second'})
        self.assertIsNone(archive.get('missing'))

    def test_a_missing_or_changed_content_is_refused(self):
        archive.put('a', {'one': b'whole'})
        key = archive.OBJECTS + json.loads(self.stored[archive.index_key('a')])['sha256']
        self.stored[key] = b'broken'
        with self.assertRaisesRegex(ValueError, 'sha256'):
            archive.get('a')
        del self.stored[key]
        with self.assertRaisesRegex(ValueError, 'sha256'):
            archive.get('a')


if __name__ == '__main__':
    unittest.main()
