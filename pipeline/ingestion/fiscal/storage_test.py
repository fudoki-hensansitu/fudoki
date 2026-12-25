import gzip
import hashlib
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from ingestion.fiscal import storage


class FetchTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(storage, 'OBJECTS', self.root))
        self.enterContext(patch('ingestion.r2.s3_keys', return_value=None))
        self.body = b'current table'
        self.reference = {'key': 'fiscal/ingestion/131041/t.parquet', 'sha256': hashlib.sha256(self.body).hexdigest(),
                          'bytes': len(self.body)}
        self.cached = self.root / self.reference['key']
        self.cached.parent.mkdir(parents=True)
        self.cached.write_bytes(b'table before re-save')

    def get(self, command, stdout, stderr):
        self.assertEqual(command[:5], ['cf', 'r2', 'objects', 'get', self.reference['key']])
        stdout.write(self.body)
        return subprocess.CompletedProcess(command, 0, None, b'')

    def test_rate_limited_get_waits_and_keeps_only_the_retried_body(self):
        calls = []

        def limited(command, stdout, stderr):
            calls.append(command)
            if len(calls) == 1:
                stdout.write(b'partial')
                return subprocess.CompletedProcess(command, 1, None, b'429 Too Many Requests')
            return self.get(command, stdout, stderr)

        with patch.object(storage.subprocess, 'run', side_effect=limited), patch('ingestion.r2.time.sleep') as sleep:
            path = storage.fetch(self.reference, remote=True)
        self.assertEqual(len(calls), 2)
        sleep.assert_called_once()
        self.assertEqual(path.read_bytes(), self.body)

    def test_remote_refetches_an_object_whose_cache_is_stale(self):
        with patch.object(storage.subprocess, 'run', side_effect=self.get) as run:
            path = storage.fetch(self.reference, remote=True)
        run.assert_called_once()
        self.assertEqual(path.read_bytes(), self.body)

    def test_local_stale_cache_stops_and_names_the_remedy(self):
        with patch.object(storage.subprocess, 'run') as run:
            with self.assertRaisesRegex(ValueError, '--remote'):
                storage.fetch(self.reference)
        run.assert_not_called()
        self.assertEqual(self.cached.read_bytes(), b'table before re-save')

    def test_remote_download_that_still_differs_stops_and_keeps_the_cache(self):
        self.body, wanted = b'other bytes', self.body
        with patch.object(storage.subprocess, 'run', side_effect=self.get):
            with self.assertRaisesRegex(ValueError, 'differs'):
                storage.fetch({**self.reference, 'sha256': hashlib.sha256(wanted).hexdigest(), 'bytes': len(wanted)},
                              remote=True)
        self.assertEqual(self.cached.read_bytes(), b'table before re-save')


class OcrTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(storage, 'OBJECTS', self.root))

    def test_one_reading_is_kept_once_and_read_back_from_r2_only_when_it_matches_its_pin(self):
        data = b'{"pages": []}'
        pin = storage.write_ocr(data, {'engine': 'apple-vision'})
        self.assertEqual(storage.write_ocr(data, {'engine': 'apple-vision'}), pin)
        stored = {}

        def put(*args, **kwargs):
            stored[args[1]] = Path(args[args.index('--file') + 1]).read_bytes()

        def get(*args, stdout, **kwargs):
            stdout.write(stored[args[1]])

        with patch.object(storage.r2, 'objects', side_effect=put):
            storage.save_ocr(pin)
        self.assertEqual(set(stored), {f'ocr/{pin["sha256"]}.json.gz', f'ocr/{pin["sha256"]}.run.json'})
        path = storage.ocr_path(pin['sha256'])
        path.unlink()
        with self.assertRaisesRegex(FileNotFoundError, '--remote'):
            storage.read_ocr(pin)
        with patch.object(storage.r2, 'objects', side_effect=get):
            self.assertEqual(storage.read_ocr(pin, remote=True), data)
            path.unlink()
            stored[f'ocr/{pin["sha256"]}.json.gz'] = gzip.compress(b'another reading')
            with self.assertRaisesRegex(ValueError, 'differs'):
                storage.read_ocr(pin, remote=True)
        self.assertFalse(path.exists())


if __name__ == '__main__':
    unittest.main()
