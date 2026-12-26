import unittest

from serving.publish import (BUILD_PACKAGES, BUILD_TOOLS, ROOT, build_modules, build_versions, classify, forgotten, next_state,
                             reading_modules, registry_codes, seed_codes, survey, version_codes)

SEEDS = {
    'pipeline/dbt/seeds/fiscal/fiscal_detail_breakdown.csv': {'131016'},
    'pipeline/dbt/seeds/evaluation/evaluation_sheet_link.csv': {'132098', '131016'},
    'pipeline/dbt/seeds/fiscal/setsu_master.csv': None,
}


BUILD = {'pipeline/ingestion/fiscal/manifest.py', 'pipeline/ingestion/lib/node_tables.py', 'pipeline/ingestion/project/run.py',
         'pipeline/staging/__init__.py', 'pipeline/serving/sync_d1.py'}
READING = {'pipeline/ingestion/project/layouts/shinagawa_sheet.py': {'131091'},
           'pipeline/ingestion/project/sheet/ocr_words.py': {'131059', '132055'}}


def scope(*paths: str) -> dict:
    return classify(list(paths), SEEDS.__getitem__, BUILD, READING)


class ClassifyTest(unittest.TestCase):
    def test_jurisdiction_declarations(self):
        self.assertEqual(scope(
            'pipeline/ingestion/fiscal/jurisdictions/131016/2024/settlement/expenditure.json',
            'pipeline/source_selection/132098.json',
            'pipeline/ingestion/project/jurisdictions/132021.json',
            'pipeline/dbt/seeds/fiscal/fiscal_detail_breakdown.csv',
        ), {'mode': 'jurisdictions', 'jurisdictions': ['131016', '132021', '132098']})

    def test_seed_without_jurisdiction_column_is_full(self):
        self.assertEqual(scope('pipeline/dbt/seeds/fiscal/setsu_master.csv')['mode'], 'full')

    def test_shared_inputs_are_full(self):
        for path in (
            'pipeline/dbt/models/marts/fiscal_line.sql',
            'pipeline/staging/__init__.py',
            'pipeline/ingestion/fiscal/manifest.py',
            'pipeline/ingestion/lib/node_tables.py',
            'pipeline/ingestion/lib/ocr_variant_chars.json',
            'pipeline/serving/sync_d1.py',
            'packages/jurisdictions/src/index.ts',
        ):
            with self.subTest(path=path):
                self.assertEqual(scope(path), {'mode': 'full', 'jurisdictions': [], 'reason': path})

    def test_converter_code_that_build_does_not_import_does_nothing(self):
        self.assertEqual(scope(
            'pipeline/ingestion/generic/tree.py',
            'pipeline/ingestion/fiscal/layouts/generic_scan/convert.py',
            'pipeline/ingestion/fiscal/layouts/generic_text/options.schema.json',
            'pipeline/ingestion/generic/patterns/catalog.json',
            'pipeline/ingestion/fiscal/jurisdictions/133612/layouts/purpose_summary_2023.json',
            'pipeline/ingestion/fiscal/verify.py',
            'pipeline/ingestion/generic/layout_settings.schema.json',
            'pipeline/ingestion/fiscal/manifest.schema.json',
        ), {'mode': 'none', 'jurisdictions': []})

    def test_pipeline_typescript_does_nothing(self):
        self.assertEqual(scope(
            'pipeline/source_selection/archive.ts',
            'pipeline/dbt/scripts/generate_setsu_master.ts',
            'pipeline/verify/boundaries.ts',
        ), {'mode': 'none', 'jurisdictions': []})

    def test_files_the_marts_do_not_read_do_nothing(self):
        self.assertEqual(scope(
            'packages/fiscal/names.ts',
            'pipeline/dbt/models/d1/_sources.yml',
            'pipeline/ingestion/minutes/jurisdictions/131105.json',
            'pipeline/source_selection/minutes/131024.jsonl',
        ), {'mode': 'none', 'jurisdictions': []})

    def test_full_keeps_the_scoped_jurisdictions(self):
        self.assertEqual(scope(
            'pipeline/ingestion/fiscal/jurisdictions/131016/2024/settlement/expenditure.json',
            'pipeline/dbt/seeds/fiscal/setsu_master.csv',
        ), {'mode': 'full', 'jurisdictions': ['131016'], 'reason': 'pipeline/dbt/seeds/fiscal/setsu_master.csv'})

    def test_unknown_input_falls_to_full(self):
        self.assertEqual(scope('pipeline/something_new/thing.toml')['mode'], 'full')

    def test_python_the_build_does_not_import_does_nothing(self):
        self.assertEqual(scope(
            'pipeline/serving/minutes_d1.py',
            'pipeline/ingestion/project/baseline.py',
            'pipeline/something_new/thing.py',
            'pipeline/package.json',
        ), {'mode': 'none', 'jurisdictions': []})

    def test_reading_code_is_scoped_to_the_jurisdictions_that_read_with_it(self):
        self.assertEqual(scope('pipeline/ingestion/project/layouts/shinagawa_sheet.py'),
                         {'mode': 'jurisdictions', 'jurisdictions': ['131091']})
        self.assertEqual(scope('pipeline/ingestion/project/sheet/ocr_words.py', 'pipeline/ingestion/project/run.py'),
                         {'mode': 'full', 'jurisdictions': ['131059', '132055'], 'reason': 'pipeline/ingestion/project/run.py'})

    def test_registry_changes_are_scoped_to_the_changed_codes(self):
        self.assertEqual(classify(['packages/jurisdictions/jurisdictions.json'], lambda path: {'131016'}, BUILD, READING),
                         {'mode': 'jurisdictions', 'jurisdictions': ['131016']})
        self.assertEqual(classify(['packages/jurisdictions/jurisdictions.json'], lambda path: None, BUILD, READING)['mode'],
                         'full')

    def test_versions_the_build_does_not_use_do_nothing(self):
        for path in ('uv.lock', 'mise.toml'):
            with self.subTest(path=path):
                self.assertEqual(classify([path], lambda _: set(), BUILD, READING), {'mode': 'none', 'jurisdictions': []})
                self.assertEqual(classify([path], lambda _: None, BUILD, READING)['mode'], 'full')

    def test_outside_inputs_and_ignored_do_nothing(self):
        self.assertEqual(scope(
            'pyproject.toml',
            'pipeline/pyproject.toml',
            'apps/docs/theme.css',
            'README.md',
            '.github/workflows/ci.yml',
            'pipeline/AGENTS.md',
            'pipeline/serving/sync_d1_test.py',
            'packages/fiscal/src/names.test.ts',
            'pipeline/ingestion/fiscal/jurisdictions/131016/2024/settlement/expenditure.digit-recheck.jsonl',
        ), {'mode': 'none', 'jurisdictions': []})


class BuildModulesTest(unittest.TestCase):
    def test_follows_what_the_build_imports(self):
        build = build_modules()
        for path in ('pipeline/dbt/scripts/prepare.py', 'pipeline/ingestion/fiscal/manifest.py',
                     'pipeline/ingestion/lib/table_columns.py', 'pipeline/ingestion/generic/page_words.py',
                     'pipeline/ingestion/generic/layout_settings.py', 'pipeline/ingestion/project/link_projects.py',
                     'pipeline/ingestion/project/sheet/__init__.py', 'pipeline/staging/__init__.py',
                     'pipeline/shared/amount.py'):
            with self.subTest(path=path):
                self.assertIn(path, build)
        for path in ('pipeline/ingestion/generic/tree.py', 'pipeline/ingestion/generic/convert.py',
                     'pipeline/ingestion/fiscal/layouts/generic_scan/convert.py', 'pipeline/ingestion/fiscal/verify.py',
                     'pipeline/ingestion/lib/node_tables.py', 'pipeline/ingestion/lib/coverage_checks.py',
                     'pipeline/ingestion/lib/tree_checks.py', 'pipeline/ingestion/lib/scan_ocr.py',
                     'pipeline/ingestion/generic/observe.py', 'pipeline/ingestion/project/sheet/ocr.py',
                     'pipeline/ingestion/project/sheet/ocr_words.py', 'pipeline/ingestion/project/layouts/shinagawa_sheet.py',
                     'pipeline/source_text/layout.py', 'pipeline/serving/publish.py'):
            with self.subTest(path=path):
                self.assertNotIn(path, build)

    def test_reading_code_maps_to_the_jurisdictions_that_read_with_it(self):
        reading = reading_modules()
        self.assertEqual(reading['pipeline/ingestion/project/layouts/shinagawa_sheet.py'], {'131091'})
        self.assertLess(len(reading['pipeline/ingestion/project/sheet/ocr_words.py']), 10)
        self.assertGreater(len(reading['pipeline/source_text/layout.py']), 40)

    def test_relative_imports_are_followed(self):
        from pathlib import Path
        from unittest import mock
        from ingestion.lib import imports

        source = b'from .lib import a\nfrom ..x.y import b\nfrom . import c\n'
        with mock.patch.object(Path, 'read_bytes', return_value=source):
            names = [n for group in imports.references(imports.PIPELINE / 'ingestion/fiscal/storage.py') for n in group]
        self.assertIn('ingestion.fiscal.lib.a', names)
        self.assertIn('ingestion.x.y.b', names)
        self.assertIn('ingestion.fiscal.c', names)


class RegistryCodesTest(unittest.TestCase):
    def registry(self, jurisdictions: dict, **rest) -> str:
        import json
        return json.dumps({'note': 'n', 'generatedAt': '2026-08-10', **rest, 'jurisdictions': jurisdictions})

    def test_changed_and_added_codes(self):
        before = self.registry({'131016': {'name': '千代田区'}, '131024': {'name': '中央区'}})
        after = self.registry({'131016': {'name': '千代田区', 'slug': 'chiyoda'}, '131024': {'name': '中央区'},
                               '131032': {'name': '港区'}}, generatedAt='2026-12-16')
        self.assertEqual(registry_codes(before, after), {'131016', '131032'})

    def test_removed_code_or_other_keys_are_full(self):
        before = self.registry({'131016': {'name': '千代田区'}, '131024': {'name': '中央区'}})
        self.assertIsNone(registry_codes(before, self.registry({'131016': {'name': '千代田区'}})))
        self.assertIsNone(registry_codes(before, self.registry({'131016': {'name': '千代田区'}, '131024': {'name': '中央区'}},
                                                               note='m')))


class VersionCodesTest(unittest.TestCase):
    TOOLS = '[tools]\nbun = "{bun}"\npython = "3.13.18"\n"conda:poppler" = {{ version = "{poppler}", postinstall = "x" }}\n'
    LOCK = '[[package]]\nname = "sqlparse"\nversion = "{sqlparse}"\n[[package]]\nname = "pdfplumber"\nversion = "{pdfplumber}"\n'

    def test_tools(self):
        before = self.TOOLS.format(bun='1.4.5', poppler='26.11.0')
        self.assertEqual(version_codes('mise.toml', before, self.TOOLS.format(bun='1.5.0', poppler='26.11.0')), set())
        self.assertIsNone(version_codes('mise.toml', before, self.TOOLS.format(bun='1.4.5', poppler='26.12.0')))

    def test_packages(self):
        before = self.LOCK.format(sqlparse='0.6.0', pdfplumber='0.11.11')
        self.assertEqual(version_codes('uv.lock', before, self.LOCK.format(sqlparse='0.6.1', pdfplumber='0.11.11')), set())
        self.assertIsNone(version_codes('uv.lock', before, self.LOCK.format(sqlparse='0.6.0', pdfplumber='0.12.0')))

    def test_packages_in_the_table_key_are_covered(self):
        from ingestion.fiscal import tables
        from ingestion.lib import imports

        self.assertLessEqual({name.split()[0] for name in imports.packages(tables.converter_files())}, BUILD_PACKAGES)

    def test_every_name_is_declared(self):
        self.assertEqual({name for name, _ in build_versions('uv.lock', (ROOT / 'uv.lock').read_text())}, BUILD_PACKAGES)
        self.assertEqual({name for name, _ in build_versions('mise.toml', (ROOT / 'mise.toml').read_text())}, BUILD_TOOLS)


class SeedCodesTest(unittest.TestCase):
    def test_changed_rows(self):
        diff = ['--- a/x.csv', '+++ b/x.csv', '@@ -1 +1 @@', '-131016,a', '+131016,b', '+132098,c', '-132284,d']
        self.assertEqual(seed_codes('jurisdiction_code,name', diff), {'131016', '132098', '132284'})

    def test_single_column_seed(self):
        self.assertEqual(seed_codes('jurisdiction_code', ['+131016']), {'131016'})

    def test_other_first_column_is_full(self):
        self.assertIsNone(seed_codes('code,name', ['+01,a']))

    def test_non_code_row_is_full(self):
        self.assertIsNone(seed_codes('jurisdiction_code,name', ['+all,a']))

    def test_applies_to_rows(self):
        header = 'priority,rule_id,applies_to,match_kan,basis'
        diff = ['+-903,a,132021,民生費,"立川市 繰出金, 07"', '-10,b,131016|132098,総務費,x']
        self.assertEqual(seed_codes(header, diff), {'132021', '131016', '132098'})

    def test_shared_rule_is_full(self):
        self.assertIsNone(seed_codes('priority,rule_id,applies_to,match_kan', ['+-903,a,132021,民生費', '+5,c,,総務費']))


def manifest_of(code: str, name: str = 'expenditure') -> str:
    return f'ingestion/fiscal/jurisdictions/{code}/2024/settlement/{name}.json'


class SurveyTest(unittest.TestCase):
    def setUp(self):
        self.codes = ('131016', '131024', '132012')
        self.names = {manifest_of(code): f'{code}-new' for code in self.codes}
        self.state = {manifest_of(code): {'name': f'{code}-old', 'content': 'same'} for code in self.codes}
        self.contents = {manifest_of(code): 'same' for code in self.codes}

    def survey(self, *, scoped=(), declared=(), dry_run=False) -> dict:
        return survey(self.names, self.state, self.contents, scoped=set(scoped), declared=set(declared), dry_run=dry_run)

    def test_only_the_jurisdictions_whose_tables_changed_join_the_declared_ones(self):
        self.assertEqual(self.survey()['jurisdictions'], [])
        self.contents[manifest_of('131024')] = 'other'
        self.assertEqual(self.survey(scoped=['132012'])['jurisdictions'], ['131024', '132012'])

    def test_a_jurisdiction_without_its_tables_is_left_out_and_reported(self):
        del self.contents[manifest_of('131016')]
        found = self.survey(scoped=self.codes)
        self.assertEqual(found['jurisdictions'], ['131024', '132012'])
        self.assertEqual((found['left_out'], found['missing']), (['131016'], [manifest_of('131016')]))

    def test_a_pull_request_does_not_fail_for_what_main_already_reports(self):
        path = manifest_of('131016')
        del self.contents[path]
        self.state[path]['missing'] = self.names[path]
        self.assertEqual(self.survey(dry_run=True)['missing'], [])
        self.assertEqual(self.survey(dry_run=True)['known_missing'], [path])
        self.assertEqual(self.survey(dry_run=True, declared=['131016'])['missing'], [path])
        self.assertEqual(self.survey()['missing'], [path])
        self.names[path] = '131016-broken'
        self.assertEqual(self.survey(dry_run=True)['missing'], [path])

    def test_a_sync_that_stopped_halfway_is_redone_even_after_the_change_is_reverted(self):
        self.names = {path: entry['name'] for path, entry in self.state.items()}
        self.assertEqual(self.survey()['jurisdictions'], [])
        self.state = forgotten(self.state, {'131024'})
        self.assertEqual(self.survey()['jurisdictions'], ['131024'])

    def test_the_state_keeps_what_was_last_synced_for_a_jurisdiction_left_out(self):
        blocked, waiting, synced = (manifest_of(code) for code in self.codes)
        del self.contents[blocked]
        self.contents[waiting] = self.contents[synced] = 'other'
        state = next_state(self.names, self.state, self.contents, {'132012'})
        self.assertEqual(state[blocked], {'name': '131016-old', 'content': 'same', 'missing': '131016-new'})
        self.assertEqual(state[waiting], self.state[waiting])
        self.assertEqual(state[synced], {'name': '132012-new', 'content': 'other'})


if __name__ == '__main__':
    unittest.main()
