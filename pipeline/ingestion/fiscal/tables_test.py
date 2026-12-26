import json
from pathlib import Path
import unittest
from unittest.mock import patch

from ingestion import archive
from ingestion.fiscal import manifest, manifest_test, tables
from ingestion.fiscal.convert import convert


class TableSetTest(manifest_test.ManifestFixture):
    def setUp(self):
        super().setUp()
        self.sets = self.root / 'sets'
        self.enterContext(patch.object(tables, 'SETS', self.sets))
        self.environment = self.enterContext(patch.object(tables, 'environment', return_value='tools'))
        self.enterContext(patch.dict(tables.KNOWN_CODE, clear=True))

    def key(self) -> str:
        return tables.key(manifest.read(self.path))

    def test_the_key_follows_every_input_and_nothing_else(self):
        before = self.key()
        self.assertEqual(self.key(), before)
        self.document['conversions'][1]['options']['encoding'] = 'utf-8-sig'
        manifest.write(self.path, self.document)
        options = self.key()
        with (self.code / 'lib/parquet.py').open('a') as stream:
            stream.write('\n_EDITED = 1\n')
        code = self.key()
        self.selection['files'][0]['scope'][0]['account'] = '特別会計'
        self.ledger.write_text(json.dumps({'selections': [self.selection]}))
        origin = self.key()
        self.environment.return_value = 'other tools'
        environment = self.key()
        with patch('ingestion.lib.source_inconsistencies.declared_for', return_value=[{'axis': '款'}]):
            inconsistency = self.key()
        self.assertEqual(len({before, options, code, origin, environment, inconsistency}), 6)

    def test_a_kept_set_is_read_back_from_r2_and_a_changed_input_misses_it(self):
        document = manifest.read(self.path)
        name = tables.keep(document, convert(self.path, self.files, self.root / 'candidate'))
        stored = {}
        with patch.object(archive.r2, 'objects', side_effect=lambda *args, **kwargs: stored.update(
                {args[1]: Path(args[args.index('--file') + 1]).read_bytes()})):
            tables.put(name)
        kept, directory = tables.load(document)
        self.assertEqual([table['table_id'] for table in kept], ['one', 'two'])
        content = tables.content(name)
        self.sets.rename(self.root / 'gone')
        with self.assertRaises(tables.Missing):
            tables.load(document)

        with patch.object(archive, 'download', side_effect=stored.get):
            self.assertEqual(tables.load(document, remote=True)[0], kept)
        self.assertEqual(tables.content(name), content)
        document['conversions'][0]['options']['encoding'] = 'utf-8-sig'
        with self.assertRaises(tables.Missing):
            tables.load(document)

    def test_an_incomplete_conversion_is_not_kept(self):
        converted = convert(self.path, self.files, self.root / 'partial', conversion_ids=['one'])
        with self.assertRaisesRegex(ValueError, 'every expected table'):
            tables.keep(manifest.read(self.path), converted)
        self.assertFalse(any(self.sets.rglob(tables.INDEX)))

    def test_a_damaged_set_is_refused(self):
        document = manifest.read(self.path)
        name = tables.keep(document, convert(self.path, self.files, self.root / 'candidate'))
        source = self.sets / name
        (source / 'one.parquet').write_bytes(b'broken')
        with self.assertRaisesRegex(ValueError, 'hash/size'):
            tables.place(document, source, self.root / 'elsewhere')
        self.assertEqual(tables.restore_all({str(self.path): name}), set())

    def test_a_set_with_a_malformed_or_short_index_counts_as_unusable(self):
        document = manifest.read(self.path)
        name = tables.keep(document, convert(self.path, self.files, self.root / 'candidate'))
        index = self.sets / name / tables.INDEX
        whole = json.loads(index.read_text())
        self.assertEqual(tables.restore_all({str(self.path): name}), {name})
        uncounted = {field: value for field, value in whole[0].items() if field != 'row_count'}
        for broken in ([], whole[:1], {}, [{}], ['one'], None, [{**whole[0], 'object': None}, whole[1]],
                       [{**whole[0], 'metadata': None}, whole[1]], [uncounted, whole[1]]):
            with self.subTest(broken=broken):
                index.write_text(json.dumps(broken))
                self.assertEqual(tables.restore_all({str(self.path): name}), set())


class PlanTest(unittest.TestCase):
    def test_a_change_of_a_check_keeps_the_pull_request_from_putting_tables(self):
        changed = ['pipeline/ingestion/lib/tree_checks.py', 'pipeline/ingestion/fiscal/unit_checks.py',
                   'pipeline/ingestion/fiscal/tables.py', 'pipeline/ingestion/lib/digit_recheck.py',
                   '.github/workflows/ingestion-tables.yml', '.github/actions/pipeline-setup/action.yml']
        content = ['pipeline/ingestion/fiscal/convert.py', 'pipeline/ingestion/lib/node_tables.py',
                   'pipeline/ingestion/fiscal/layouts/csv/convert.py', 'pipeline/source_selection/131016.json',
                   'pipeline/ingestion/fiscal/jurisdictions/131016/2024/settlement/expenditure.json']
        self.assertEqual(tables.gate_changes([*changed, *content]), changed)

    def test_a_new_pattern_name_changes_no_other_key_and_still_puts_tables(self):
        self.assertNotIn(tables.PATTERN_NAMES, tables.assembly_files())
        self.assertEqual(tables.gate_changes(['pipeline/ingestion/generic/patterns/catalog.json']), [])

    def test_manifests_that_read_the_text_of_one_original_are_converted_together_and_none_is_lost(self):
        paths = manifest.paths()
        sharded = tables.shards(paths)
        self.assertEqual(sorted(path for shard in sharded for path in shard), paths)
        self.assertLessEqual(len(sharded), tables.MAX_SHARDS)
        owners: dict[str, set[int]] = {}
        for index, shard in enumerate(sharded):
            for path in shard:
                for conversion in json.loads(path.read_text())['conversions']:
                    if conversion['converter'] in tables.SCANNED:
                        continue
                    for item in conversion['inputs']:
                        owners.setdefault(item['sha256'], set()).add(index)
        self.assertTrue(all(len(shards) == 1 for shards in owners.values()))


if __name__ == '__main__':
    unittest.main()
