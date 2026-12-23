from copy import deepcopy
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

import duckdb
import jsonschema

from ingestion.fiscal import manifest, storage
from ingestion.fiscal.run import convert
from ingestion.fiscal.run import table_receipt, verify_sums


class ManifestFixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.code = self.root / 'ingestion'
        self.pipeline = self.root / 'pipeline'
        self.source = self.pipeline / 'source_selection'
        self.source.mkdir(parents=True)
        self.files = {}
        original_code = manifest.INGESTION
        for name in ('fiscal/layouts/csv/convert.py', 'fiscal/layouts/csv/options.schema.json',
                     'lib/conversion.py', 'lib/parquet.py'):
            target = self.code / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(original_code / name, target)
        self.patch = patch.multiple(manifest, INGESTION=self.code, PIPELINE=self.pipeline,
                                    JURISDICTIONS=self.root/'jurisdictions')
        self.patch.start()
        self.receipts = {}
        self.enterContext(patch.object(storage, '_RECEIPTS', self.receipts))
        self.target = {'jurisdiction': '131016', 'fiscal_year': 2024, 'document_kind': 'initial'}
        originals = []
        archived = []
        conversions = []
        for index, (ident, data) in enumerate([('one', '名称,金額\n事業A,"1,000"\n'), ('two', '名称,金額\n事業B,0\n')], 1):
            file = self.root / f'{ident}.csv'
            file.write_text(data)
            sha = manifest.sha_file(file)
            self.files[sha] = str(file)
            originals.append({'format': 'csv', 'sha256': sha, 'download_url': f'https://example.test/{ident}.csv',
                              'scope': [{'account': '一般会計', 'direction': 'expenditure'}]})
            archived.append({'sha256': sha, 'key': f'fiscal/source-selection/131016/2024/initial-{index}.csv'})
            conversions.append({'id': ident, 'converter': 'fiscal/layouts/csv/convert.py',
                'inputs': [{'sha256': sha}],
                'options': {'encoding': 'utf-8', 'table_id': ident},
                'expected_tables': [{'table_id': ident}]})
        self.selection = {'target': self.target, 'status': 'selected', 'files': originals,
                          'archive': {'bucket': 'fudoki-inputs', 'files': archived}}
        self.ledger = self.source / '131016.json'
        self.ledger.write_text(json.dumps({'selections': [self.selection]}))
        self.document = {'schema_version': 2, 'target': self.target, 'direction': 'expenditure',
                         'conversions': conversions, 'tables': []}
        self.path = self.root / 'jurisdictions/131016/2024/initial/expenditure.json'
        manifest.write(self.path, self.document)

    def tearDown(self):
        self.patch.stop()
        self.tmp.cleanup()

    def store(self, document: dict) -> None:
        for table in document['tables']:
            self.receipts[storage.receipt_id(document, table['table_id'])] = deepcopy(table)

    @staticmethod
    def candidate(result: dict) -> dict:
        return json.loads(Path(result['candidate']).read_text())

    @staticmethod
    def check_tables(document: dict) -> None:
        manifest.validate(document)
        manifest.validate_tables(document, document['tables'])


class ManifestWorkflowTest(ManifestFixture):

    def test_statement_kind_is_a_shared_declared_form_not_a_free_gate_override(self):
        document = deepcopy(self.document)
        for kind in ('ordinary', 'public-enterprise'):
            document['conversions'][0]['statement_kind'] = kind
            manifest.validate(document)
        document['conversions'][0]['statement_kind'] = 'skip-checks'
        with self.assertRaises(jsonschema.ValidationError):
            manifest.validate(document)

    def test_multiple_originals_and_conversions_preserve_raw_values_and_do_not_claim_saved(self):
        result = convert(self.path, self.files, self.root / 'candidate')
        self.assertEqual(result['status'], 'candidate')
        self.assertEqual(result['tables'], 2)
        checks = json.loads((self.root/'candidate/one.checks.json').read_text())
        self.assertEqual(checks['status'], 'passed')
        self.assertEqual(checks['check'], 'csv_to_parquet_preservation')
        self.assertEqual(checks['origin_sha256'], manifest.sha_file(Path(next(iter(self.files.values())))))
        self.assertEqual(checks['parquet_sha256'], manifest.sha_file(self.root/'candidate/one.parquet'))
        self.assertNotIn('tables', json.loads(self.path.read_text()))
        self.assertEqual(self.receipts, {})
        candidate = json.loads(Path(result['candidate']).read_text())
        manifest.validate(candidate)
        manifest.require_current(candidate)
        with duckdb.connect() as con:
            values = con.execute('select 名称, 金額 from read_parquet(?)', [str(self.root/'candidate/one.parquet')]).fetchall()
        self.assertEqual(values, [('事業A', '1,000')])

    def test_csv_preservation_failure_stops_before_saving_or_registry_update(self):
        before = self.path.read_bytes()
        with patch('ingestion.lib.conversion.verify_csv', side_effect=ValueError('CSV preservation failed')), \
             patch('ingestion.fiscal.run.keep') as save, patch('ingestion.fiscal.run.cleanup') as cleanup:
            with self.assertRaisesRegex(ValueError, 'CSV preservation failed'):
                convert(self.path, self.files, self.root/'rejected', remote=True, record=True)
        save.assert_not_called()
        cleanup.assert_not_called()
        self.assertEqual(self.path.read_bytes(), before)
        self.assertFalse((self.root/'rejected/manifest.json').exists())
        self.assertFalse((self.root/'rejected/one.parquet').exists())
        self.assertEqual(json.loads((self.root/'rejected/one.checks.json').read_text())['status'], 'failed')

    def test_converter_metadata_survives_registry_readback_and_unchanged_reconversion(self):
        metadata = {
            'units': [{'text': '千円', 'scope': {'kind': 'columns', 'columns': ['金額']}}],
            'notes': [{'text': '原典の注記', 'scope': {'kind': 'table'}}],
            'column_contexts': [
                {'columns': ['名称'], 'header_path': [], 'grain_columns': ['名称'], 'semantic_role': 'project'},
                {'columns': ['金額'], 'header_path': [], 'grain_columns': ['名称'], 'semantic_role': 'setsu'},
            ],
        }
        code = self.code/'fiscal/layouts/csv/convert.py'
        code.write_text(code.read_text().replace('    return {table_id: output}',
            f"    return {{table_id: {{'path': output, 'metadata': {metadata!r}}}}}"))
        with patch('ingestion.fiscal.run.keep'), patch('ingestion.fiscal.run.cleanup'):
            saved = self.candidate(convert(self.path, self.files, self.root/'annotated', remote=True, record=True))
        self.assertEqual(saved['tables'][0]['metadata'], metadata)
        self.store(saved)
        self.assertEqual(storage.attach(manifest.read(self.path))['tables'][0]['metadata'], metadata)
        with duckdb.connect() as con:
            columns = con.execute('describe select * from read_parquet(?)',
                                  [str(self.root/'annotated/one.parquet')]).fetchall()
            values = con.execute('select 金額 from read_parquet(?)',
                                 [str(self.root/'annotated/one.parquet')]).fetchall()
        self.assertEqual([row[0] for row in columns], ['名称', '金額', 'source_line_start', 'source_line_end'])
        self.assertEqual(values, [('1,000',)])

    def test_csv_tables_are_out_of_scope_for_tree_checks(self):
        with patch('ingestion.fiscal.run.keep'), patch('ingestion.fiscal.run.cleanup'):
            saved = self.candidate(convert(self.path, self.files, self.root/'saved', remote=True, record=True))
        results = verify_sums(saved, lambda table: self.root/'saved'/f'{table["table_id"]}.parquet')
        self.assertEqual({item['status'] for item in results}, {'対象外'})

    def test_metadata_unknown_columns_stop_before_upload_and_invalid_scopes_are_rejected(self):
        code = self.code/'fiscal/layouts/csv/convert.py'
        metadata = {'units': [{'text': '千円', 'scope': {'kind': 'columns', 'columns': ['存在しない列']}}]}
        code.write_text(code.read_text().replace('    return {table_id: output}',
            f"    return {{table_id: {{'path': output, 'metadata': {metadata!r}}}}}"))
        before = self.path.read_bytes()
        with patch('ingestion.fiscal.run.keep') as save:
            with self.assertRaisesRegex(ValueError, 'missing Parquet columns'):
                convert(self.path, self.files, self.root/'bad-metadata', remote=True, record=True)
        save.assert_not_called()
        self.assertEqual(self.path.read_bytes(), before)
        for invalid in (
            {'units': [{'text': '千円', 'scope': {'kind': 'table', 'columns': ['金額']}}]},
            {'units': [{'text': '千円', 'scope': {'kind': 'columns', 'columns': []}}]},
            {'column_contexts': [{'columns': ['金額'], 'header_path': [], 'grain_columns': ['別の目']}]},
            {'column_contexts': [{'columns': ['金額'], 'header_path': [], 'grain_columns': ['名称']}]*2},
            {'column_contexts': [{'columns': ['金額'], 'header_path': [], 'grain_columns': ['名称'], 'semantic_role': 'unknown'}]},
            {'aggregation': 'sum'},
        ):
            with self.subTest(metadata=invalid), self.assertRaises((ValueError, jsonschema.ValidationError)):
                manifest.validate_metadata(invalid, ['名称', '金額'])

    def test_original_changed_during_conversion_stops_before_saving(self):
        code = self.code / 'fiscal/layouts/csv/convert.py'
        code.write_text(code.read_text().replace('    return {table_id: output}',
                                                "    source['path'].write_text('changed')\n    return {table_id: output}"))
        before = self.path.read_bytes()
        with patch('ingestion.fiscal.run.keep') as save:
            with self.assertRaisesRegex(ValueError, 'original changed during conversion'):
                convert(self.path, self.files, self.root/'changed', remote=True, record=True)
        save.assert_not_called()
        self.assertEqual(self.path.read_bytes(), before)
        self.assertFalse((self.root/'changed/manifest.json').exists())

    def test_structural_errors_and_unknown_options_are_rejected_before_conversion(self):
        for mutate in (lambda d: d.update(extra=True),
                       lambda d: d['conversions'].append(deepcopy(d['conversions'][0])),
                       lambda d: d['conversions'][1]['expected_tables'][0].update(table_id='one'),
                       lambda d: d['conversions'][0]['expected_tables'][0].update(declaration={'definition_files': {}}),
                       lambda d: d['conversions'][0]['expected_tables'][0].update(legacy_path='dbt/path'),
                       lambda d: d['conversions'][0].update(converter='../../outside.py'),
                       lambda d: d['conversions'][0]['options'].update(typo=True)):
            document = deepcopy(self.document)
            mutate(document)
            with self.assertRaises((ValueError, jsonschema.ValidationError)):
                manifest.validate(document)
        with self.assertRaises(ValueError):
            manifest.write(self.path.with_name('revenue.json'), self.document)

    def test_upstream_changes_account_mismatch_and_changed_bytes_stop_execution(self):
        altered = deepcopy(self.document)
        altered['direction'] = 'revenue'
        manifest.validate(altered)
        with self.assertRaises(ValueError):
            manifest.resolved_inputs(altered, altered['conversions'][0])
        manifest.write(self.path, self.document)
        self.selection['status'] = 'unselected'
        self.ledger.write_text(json.dumps({'selections': [self.selection]}))
        with self.assertRaises(ValueError):
            convert(self.path, self.files, self.root / 'bad-selection')
        self.selection['status'] = 'selected'
        self.ledger.write_text(json.dumps({'selections': [self.selection]}))
        Path(next(iter(self.files.values()))).write_text('changed')
        with self.assertRaises(ValueError):
            convert(self.path, self.files, self.root / 'bad-bytes')

    def test_fingerprint_tracks_only_relevant_conditions_and_not_result_fields(self):
        conversion = self.document['conversions'][0]
        before = manifest.fingerprint(self.document, conversion)
        self.document['tables'] = [{'anything': 'result fields excluded'}]
        self.assertEqual(manifest.fingerprint(self.document, conversion), before)
        (self.code/'unrelated.py').write_text('# unrelated')
        self.assertEqual(manifest.fingerprint(self.document, conversion), before)
        with (self.code/'lib/parquet.py').open('a') as stream:
            stream.write('\n_EDITED = "relevant code change"\n')
        self.assertNotEqual(manifest.fingerprint(self.document, conversion), before)

    def test_relative_imports_and_literal_config_files_invalidate_fingerprint(self):
        conversion = self.document['conversions'][0]
        layout = self.code/'fiscal/layouts/csv'
        (layout/'__init__.py').write_text('')
        (layout/'decoder.py').write_text('VALUE = 1\n')
        code = layout/'convert.py'
        code.write_text(code.read_text() + '\nfrom . import decoder\n')
        before = manifest.fingerprint(self.document, conversion)
        (layout/'decoder.py').write_text('VALUE = 2\n')
        self.assertNotEqual(manifest.fingerprint(self.document, conversion), before)
        extra = layout/'dictionary.json'
        extra.write_text('{}')
        code.write_text(code.read_text() + '\nCONFIG = \"dictionary.json\"\n')
        manifest.validate(self.document)
        before = manifest.fingerprint(self.document, conversion)
        extra.write_text('{"word":"new"}')
        self.assertNotEqual(manifest.fingerprint(self.document, conversion), before)

    def test_registry_imported_by_a_converter_does_not_stale_its_tables(self):
        conversion = self.document['conversions'][0]
        code = self.code/'fiscal/layouts/csv/convert.py'
        code.write_text(code.read_text() + '\nfrom ingestion.fiscal.manifest import validate_metadata\n')
        self.assertNotIn('fiscal/manifest.py', manifest.dependencies(conversion))
        registry = self.code/'fiscal/manifest.py'
        registry.write_text('SCHEMA = "manifest.schema.json"\n')
        before = manifest.fingerprint(self.document, conversion)
        registry.write_text('SCHEMA = "manifest.schema.json"  # edited\n')
        self.assertEqual(manifest.fingerprint(self.document, conversion), before)

    def test_check_only_module_is_left_out_of_fingerprint_but_table_code_is_not(self):
        conversion = self.document['conversions'][0]
        code = self.code/'fiscal/layouts/csv/convert.py'
        (self.code/'lib/tree_checks.py').write_text('def check_tree(rows):\n    return bool(rows)\n')
        (self.code/'lib/shaping.py').write_text('VALUE = 1\n')
        code.write_text(code.read_text() + '\nfrom ingestion.lib.tree_checks import check_tree\n'
                        'from ingestion.lib import shaping\n')
        self.assertNotIn('lib/tree_checks.py', manifest.dependencies(conversion))
        self.assertIn('lib/shaping.py', manifest.dependencies(conversion))
        before = manifest.fingerprint(self.document, conversion)
        (self.code/'lib/tree_checks.py').write_text('def check_tree(rows):\n    return len(rows) > 1\n')
        self.assertEqual(manifest.fingerprint(self.document, conversion), before)
        (self.code/'lib/shaping.py').write_text('VALUE = 2\n')
        self.assertNotEqual(manifest.fingerprint(self.document, conversion), before)

    @patch.object(manifest, 'discovery_patterns', return_value={})
    def test_check_module_whose_result_shapes_the_table_stays_in_the_fingerprint(self, _patterns):
        conversion = self.document['conversions'][0]
        code = self.code/'fiscal/layouts/csv/convert.py'
        (self.code/'generic').mkdir(exist_ok=True)
        (self.code/'generic/discovery.py').write_text('from ingestion.lib.tree_checks import check_tree\n')
        (self.code/'lib/tree_checks.py').write_text('def check_tree(rows):\n    return bool(rows)\n')
        code.write_text(code.read_text() + '\nfrom ingestion.generic import discovery\n')
        self.assertIn('generic/discovery.py', manifest.dependencies(conversion))
        self.assertIn('lib/tree_checks.py', manifest.dependencies(conversion))
        before = manifest.fingerprint(self.document, conversion)
        (self.code/'lib/tree_checks.py').write_text('def check_tree(rows):\n    return len(rows) > 1\n')
        self.assertNotEqual(manifest.fingerprint(self.document, conversion), before)

    def test_check_module_that_produces_tables_is_refused(self):
        conversion = self.document['conversions'][0]
        code = self.code/'fiscal/layouts/csv/convert.py'
        code.write_text(code.read_text() + '\nfrom ingestion.lib import tree_checks\n')
        for source, reason in (
                ('def write_tables(rows):\n    return rows\n', 'write_tables'),
                ('from ingestion.lib.parquet import write_parquet\n'
                 'def check(rows, path):\n    write_parquet(path, rows)\n', 'write_parquet'),
                ('def check(path):\n    path.write_text("x")\n', 'write_text'),
                ('def check(path):\n    open(path, "w")\n', 'for writing'),
                ('def check(path):\n    open(path, mode="a")\n', 'for writing'),
                ('def check(con):\n    con.execute("copy t to \'x.parquet\' (format parquet)")\n', 'Parquet'),
                ('def check(con, path):\n    con.execute(f"copy t to \'{path}\' (format parquet)")\n', 'Parquet'),
                ('import shutil\ndef check(a, b):\n    shutil.move(a, b)\n', 'move')):
            with self.subTest(reason=reason):
                (self.code/'lib/tree_checks.py').write_text(source)
                with self.assertRaisesRegex(ValueError, f'tree_checks.py must not produce tables.*{reason}'):
                    manifest.dependencies(conversion)
        (self.code/'lib/tree_checks.py').write_text(
            'def check(path):\n    with open(path) as stream:\n        return stream.read() == ""\n')
        self.assertNotIn('lib/tree_checks.py', manifest.dependencies(conversion))

    @patch.object(manifest, 'discovery_patterns', return_value={})
    def test_check_module_is_refused_whichever_importer_is_read_first(self, _patterns):
        conversion = self.document['conversions'][0]
        code = self.code/'fiscal/layouts/csv/convert.py'
        original = code.read_text()
        (self.code/'generic').mkdir(exist_ok=True)
        (self.code/'generic/discovery.py').write_text('from ingestion.lib.tree_checks import check_tree\n')
        (self.code/'lib/node_tables.py').write_text('from ingestion.lib import tree_checks\n')
        (self.code/'lib/tree_checks.py').write_text('def write_tables(rows):\n    return rows\n')
        lines = ['from ingestion.generic import discovery\n', 'from ingestion.lib import node_tables\n']
        for order in (lines, lines[::-1]):
            with self.subTest(order=order):
                code.write_text(original + '\n' + ''.join(order))
                with self.assertRaisesRegex(ValueError, 'tree_checks.py must not produce tables'):
                    manifest.dependencies(conversion)

    def test_saved_table_keys_ownership_completeness_and_empty_outputs(self):
        result = convert(self.path, self.files, self.root/'candidate')
        candidate = json.loads(Path(result['candidate']).read_text())
        for mutate in (lambda d: d['tables'][0]['object'].update(key=d['tables'][0]['object']['key'].replace('expenditure', 'revenue')),
                       lambda d: d['tables'].pop(),
                       lambda d: d['tables'][0].update(conversion_id='two'),
                       lambda d: d['tables'][0].update(row_count=0)):
            bad = deepcopy(candidate)
            mutate(bad)
            with self.assertRaises((ValueError, jsonschema.ValidationError)):
                self.check_tables(bad)

    def test_zero_row_node_or_amount_receipt_is_rejected(self):
        result = convert(self.path, self.files, self.root/'paired-candidate')
        candidate = json.loads(Path(result['candidate']).read_text())
        table = candidate['tables'][0]
        reference = {'object': table.pop('object'), 'row_count': table.pop('row_count')}
        table.pop('metadata', None)
        table.update(account='一般会計', notes=[], unread_amount_count=0, unresolved_parent_count=0)
        for kind in ('nodes', 'amounts'):
            table[kind] = deepcopy(reference)
            table[kind]['object']['key'] = manifest.object_key(candidate, table['table_id'], kind)
        with patch.object(manifest, 'resolved_inputs', return_value=[{'format':'pdf','scope':[{'account':'一般会計'}]}]):
            manifest.validate(candidate)
            for kind in ('nodes', 'amounts'):
                bad = deepcopy(candidate)
                bad['tables'][0][kind]['row_count'] = 0
                with self.subTest(kind=kind), self.assertRaises(jsonschema.ValidationError):
                    manifest.validate(bad)

    def test_partial_execution_cannot_drop_unsaved_tables(self):
        with self.assertRaises(ValueError):
            convert(self.path, self.files, self.root/'partial', conversion_ids=['one'])

    def test_partial_remote_conversion_only_uploads_selected_table(self):
        result = convert(self.path, self.files, self.root/'partial-baseline')
        saved = json.loads(Path(result['candidate']).read_text())
        saved['tables'][0]['metadata'] = {
            'notes': [{'text': '既存の原典注記', 'scope': {'kind': 'table'}}]}
        self.store(saved)
        local = {t['object']['sha256']: self.root/'partial-baseline'/f'{t["table_id"]}.parquet'
                 for t in saved['tables']}
        old_bytes = {sha: path.read_bytes() for sha, path in local.items()}
        with patch('ingestion.fiscal.run.fetch', side_effect=lambda ref, **kwargs: local[ref['sha256']]), \
             patch('ingestion.fiscal.run.keep') as save, patch('ingestion.fiscal.run.cleanup'):
            result = convert(self.path, self.files, self.root/'partial-remote',
                             conversion_ids=['two'], remote=True, record=True)
        save.assert_called_once()
        self.assertEqual(save.call_args.args[1]['table_id'], 'two')
        self.assertNotIn('tables', json.loads(self.path.read_text()))
        published = self.candidate(result)
        self.assertEqual(published['tables'][0], saved['tables'][0])
        self.assertEqual(published['conversions'], saved['conversions'])
        self.assertEqual({sha: path.read_bytes() for sha, path in local.items()}, old_bytes)
        manifest.require_current(published)

    def test_failed_upload_does_not_replace_registry_or_delete_old_objects(self):
        before = self.path.read_bytes()
        with patch('ingestion.fiscal.run.keep', side_effect=[None, RuntimeError('upload failed')]), \
             patch('ingestion.fiscal.run.cleanup') as cleanup:
            with self.assertRaisesRegex(RuntimeError, 'upload failed'):
                convert(self.path, self.files, self.root/'failed-upload', remote=True, record=True)
        self.assertEqual(self.path.read_bytes(), before)
        cleanup.assert_not_called()

    def test_readback_rejects_changed_conversion_code(self):
        result = convert(self.path, self.files, self.root/'candidate')
        candidate = json.loads(Path(result['candidate']).read_text())
        manifest.require_current(candidate)
        with (self.code/'lib/parquet.py').open('a') as stream:
            stream.write('\n_EDITED = "changed extraction dependency"\n')
        with self.assertRaisesRegex(ValueError, 'Stale saved table'):
            manifest.require_current(candidate)

    def retained_extension(self):
        generated = json.loads(Path(convert(self.path, self.files, self.root/'baseline')['candidate']).read_text())
        saved = deepcopy(self.document)
        local = {t['object']['sha256']: self.root/'baseline'/f'{t["table_id"]}.parquet' for t in generated['tables']}
        for conversion, table in zip(saved['conversions'], generated['tables'], strict=True):
            saved['tables'].append(table_receipt(saved, conversion, table['table_id'], local[table['object']['sha256']]))
        saved['tables'][0]['metadata'] = {'notes': [{'text': '既存の原典注記', 'scope': {'kind': 'table'}}]}
        self.store(saved)
        manifest.require_current(saved)
        plan = deepcopy(saved)
        plan['tables'] = []
        plan['conversions'].append({'id': 'three', 'converter': 'fiscal/layouts/csv/convert.py',
                                   'inputs': deepcopy(self.document['conversions'][0]['inputs']),
                                   'options': {'encoding': 'utf-8', 'table_id': 'three'}, 'expected_tables': [{'table_id': 'three'}]})
        plan_path = self.root/'extension.json'
        plan_path.write_text(json.dumps(plan))
        new_files = {sha: self.files[sha] for sha in [plan['conversions'][-1]['inputs'][0]['sha256']]}
        return saved, local, plan, plan_path, new_files

    def test_convert_extension_preserves_retained_bytes_receipts_and_only_saves_new_table(self):
        saved, local, plan, plan_path, new_files = self.retained_extension()
        before = self.path.read_bytes()
        old_bytes = {sha: path.read_bytes() for sha, path in local.items()}
        fingerprints = manifest.fingerprints(saved)
        with patch('ingestion.fiscal.run.fetch', side_effect=lambda ref, **kwargs: local[ref['sha256']]), \
             patch('ingestion.fiscal.run.keep') as save, patch('ingestion.fiscal.run.cleanup') as cleanup:
            result = convert(self.path, new_files, self.root/'extended-local', extend_plan=plan_path)
            candidate = json.loads(Path(result['candidate']).read_text())
            self.assertEqual(result['tables'], 3)
            self.assertEqual(candidate['tables'][:2], saved['tables'])
            self.assertEqual(self.path.read_bytes(), before)
            save.assert_not_called()
            cleanup.assert_not_called()
            self.assertEqual({sha: path.read_bytes() for sha, path in local.items()}, old_bytes)
            with patch('ingestion.fiscal.run.manifest.write', wraps=manifest.write) as write:
                result = convert(self.path, new_files, self.root/'extended-remote', extend_plan=plan_path, remote=True, record=True)
                write.assert_called_once()
            save.assert_called_once()
            self.assertEqual(save.call_args.args[1]['table_id'], 'three')
            self.assertEqual(manifest.read(self.path)['conversions'], plan['conversions'])
            published = self.candidate(result)
            self.assertEqual(published['tables'][:2], saved['tables'])
            self.assertEqual(published['conversions'], plan['conversions'])
            self.assertEqual({key: value for key, value in manifest.fingerprints(published).items() if key in fingerprints}, fingerprints)
            cleanup.assert_not_called()
            self.assertEqual({sha: path.read_bytes() for sha, path in local.items()}, old_bytes)
            manifest.require_current(published)

    def test_convert_extension_upload_failure_or_retained_hash_size_mismatch_keeps_registry(self):
        saved, local, plan, plan_path, new_files = self.retained_extension()
        before = self.path.read_bytes()
        with patch('ingestion.fiscal.run.fetch', side_effect=lambda ref, **kwargs: local[ref['sha256']]), \
             patch('ingestion.fiscal.run.keep', side_effect=RuntimeError('new upload failed')) as save, \
             patch('ingestion.fiscal.run.cleanup') as cleanup, patch('ingestion.fiscal.run.manifest.write') as write:
            with self.assertRaisesRegex(RuntimeError, 'new upload failed'):
                convert(self.path, new_files, self.root/'extension-failed', extend_plan=plan_path, remote=True, record=True)
            self.assertEqual(self.path.read_bytes(), before)
            self.assertEqual(save.call_args.args[1]['table_id'], 'three')
            cleanup.assert_not_called()
            write.assert_not_called()
        for case in ('bytes', 'sha256'):
            invalid = deepcopy(saved)
            if case == 'bytes':
                invalid['tables'][0]['object']['bytes'] += 1
                wrong = local[saved['tables'][0]['object']['sha256']]
            else:
                wrong = self.root/'corrupted.parquet'
                wrong.write_bytes(b'changed')
            self.store(invalid)
            before = self.path.read_bytes()
            with patch('ingestion.fiscal.run.fetch', return_value=wrong), patch('ingestion.fiscal.run.keep') as save:
                with self.subTest(case=case), self.assertRaisesRegex(ValueError, 'hash/size'):
                    convert(self.path, new_files, self.root/('corrupt-' + case), extend_plan=plan_path, remote=True, record=True)
                self.assertEqual(self.path.read_bytes(), before)
                save.assert_not_called()

    def test_convert_extension_rejects_changed_definitions_scope_receipts_and_ambiguous_new_ids(self):
        saved, local, plan, plan_path, new_files = self.retained_extension()
        before = self.path.read_bytes()
        changes = (
            lambda p: p.update(target={**p['target'], 'fiscal_year': 2025}),
            lambda p: p.update(direction='revenue'),
            lambda p: p['conversions'][0]['options'].update(encoding='shift_jis'),
            lambda p: p['tables'].extend(saved['tables']),
            lambda p: p['conversions'][-1].update(id='one'),
            lambda p: p['conversions'][-1]['expected_tables'][0].update(table_id='one'),
            lambda p: p['conversions'][-1]['expected_tables'].append({'table_id': 'four'}),
            lambda p: p['conversions'].pop(),
        )
        with patch('ingestion.fiscal.run.fetch') as fetch, patch('ingestion.fiscal.run.keep') as save:
            for index, mutate in enumerate(changes):
                invalid = deepcopy(plan)
                mutate(invalid)
                plan_path.write_text(json.dumps(invalid))
                with self.subTest(case=index), self.assertRaises((ValueError, jsonschema.ValidationError)):
                    convert(self.path, new_files, self.root/f'invalid-{index}', extend_plan=plan_path, remote=True, record=True)
                self.assertEqual(self.path.read_bytes(), before)
            plan_path.write_text(json.dumps(plan))
            for ids in (['one'], ['three', 'three'], ['one', 'three']):
                with self.subTest(ids=ids), self.assertRaisesRegex(ValueError, 'one new ID'):
                    convert(self.path, new_files, self.root/'invalid-choice', extend_plan=plan_path, conversion_ids=ids)
            fetch.assert_not_called()
            save.assert_not_called()

    def test_schema_rejects_removed_input_and_conversion_fields(self):
        for fields in ({'format': 'csv'}, {'scope': [{'account': '一般会計'}]}):
            bad = deepcopy(self.document)
            bad['conversions'][0]['inputs'][0].update(fields)
            with self.assertRaises(jsonschema.ValidationError):
                manifest.validate(bad)
        for fields in ({'dependencies': []}, {'dependencies': ['lib/parquet.py']}, {'options_schema': 'fiscal/layouts/csv/options.schema.json'}):
            bad = deepcopy(self.document)
            bad['conversions'][0].update(fields)
            with self.assertRaises(jsonschema.ValidationError):
                manifest.validate(bad)
        for field, value in (('candidate_id', 'chosen'), ('status', 'planned')):
            bad = deepcopy(self.document)
            bad[field] = value
            with self.assertRaises(jsonschema.ValidationError):
                manifest.validate(bad)
        result = convert(self.path, self.files, self.root/'candidate')
        saved = json.loads(Path(result['candidate']).read_text())
        for field, value in (('runtime', {}), ('origins', []), ('empty_confirmed', False), ('schema', [])):
            bad = deepcopy(saved)
            bad['tables'][0][field] = value
            with self.assertRaises(jsonschema.ValidationError):
                manifest.validate(bad)



if __name__ == '__main__':
    unittest.main()
