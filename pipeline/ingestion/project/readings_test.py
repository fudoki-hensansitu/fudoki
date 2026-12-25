import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ingestion import archive
from ingestion.project import readings, run


class ReadingsTest(unittest.TestCase):
    def test_a_code_change_that_reads_the_same_adds_no_object_and_each_reading_returns_to_its_source(self):
        stored: dict[str, bytes] = {}
        sources = [{'jurisdiction': '131016', 'sha256': sha * 64, 'layout': 'sheet'} for sha in 'ba']
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(run, READINGS=root / 'readings', PAGE_TEXTS=root / 'texts'))
        self.enterContext(patch.object(archive, 'upload', side_effect=stored.__setitem__))
        self.enterContext(patch.object(archive, 'download', side_effect=stored.get))
        self.enterContext(patch.object(readings.r2, 'listing', side_effect=lambda *_: set(stored)))
        self.enterContext(patch.object(run, 'origins', return_value={'sheets': []}))
        self.enterContext(patch.object(run, 'sheet_sources', return_value=sources))
        for code in ('old', 'new'):
            with patch.object(run, 'code', return_value=code):
                for source in sources:
                    run.reading_cache(source).parent.mkdir(exist_ok=True)
                    run.reading_cache(source).write_text(source['sha256'])
                self.assertEqual(readings.save(), ['131016'])
                self.assertEqual(readings.save(), [])
                for source in sources:
                    run.reading_cache(source).unlink()
                readings.restore(sources)
                self.assertEqual([run.reading_cache(source).read_text() for source in sources],
                                 [source['sha256'] for source in sources])
        self.assertEqual(sum(key.startswith(archive.OBJECTS) for key in stored), 1)
        self.assertEqual(sum(key.startswith(archive.INDEX) for key in stored), 2)


if __name__ == '__main__':
    unittest.main()
