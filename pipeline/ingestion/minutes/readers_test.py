import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from ingestion.minutes import readers
from ingestion.minutes.readers import CODES, reader

ISLAND = {'reader': 'kozushima', 'speakers': {'plenary': ['role_paren_name'], 'committee': ['role_paren_name']}}
VOICES = {'cgi': 'https://example.jp/voiweb.exe', 'marks': {'○': 'chair'}, 'role_field': False, 'headings': ''}


class ReaderTest(unittest.TestCase):
    def test_declared(self):
        self.assertEqual([reader(code).code for code in CODES], CODES)

    def rejects(self, code: str, declared: dict) -> None:
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, f'{code}.json').write_text(json.dumps(declared), encoding='utf-8')
            with mock.patch.object(readers, 'JURISDICTIONS', Path(directory)), self.assertRaises(ValueError):
                reader(code)

    def test_rejects(self):
        self.rejects('133647', ISLAND | {'reader': 'discussnet'})
        self.rejects('133647', ISLAND | {'voices': VOICES})
        self.rejects('131156', ISLAND | {'reader': 'voices'})
        self.rejects('131156', ISLAND | {'reader': 'voices', 'voices': VOICES | {'marks': {'○': 'speaker'}}})
        self.rejects('133647', ISLAND | {'speakers': {'plenary': ['nope'], 'committee': []}})
        self.rejects('133647', ISLAND | {'speaker': {}})
        self.rejects('131156', ISLAND | {'reader': 'voices', 'voices': VOICES | {'marks': {'★': 'chair'}}})
        self.rejects('131156', ISLAND | {'reader': 'voices', 'voices': {k: v for k, v in VOICES.items() if k != 'cgi'}})
        self.rejects('131105', ISLAND | {'reader': 'kensakusystem'})
        self.rejects('131105', ISLAND | {'reader': 'kensakusystem', 'kensakusystem': {'tenant': 'meguro', 'host': 'x'}})
        self.rejects('133647', {'reader': 'kozushima'})
        self.rejects('133647', ISLAND | {'speakers': {'plenary': [], 'committee': [], 'head_role': True}})
        self.rejects('133647', ISLAND | {'speakers': {'plenary': [], 'committee': [], 'head': 'false'}})
        self.rejects('133647', ISLAND | {'speakers': {'plenary': [], 'committee': [], 'surname_only': 'true'}})
        self.rejects('133621', ISLAND)


if __name__ == '__main__':
    unittest.main()
