import unittest
from unittest.mock import patch

import ingestion.generic.layout_settings
from ingestion.lib.source_inconsistencies import declared_for


def document(excerpt=None):
    workflow = {'layout': {'pattern': 'running_titles',
                           'options': {'excerpt': excerpt} if excerpt else {}}}
    return {'target': {'jurisdiction': '072079', 'fiscal_year': 2026, 'document_kind': 'initial'},
            'direction': 'expenditure',
            'conversions': [{'id': 'general-initial', 'options': {'workflow': workflow},
                             'expected_tables': [{'table_id': 'general-initial'}]}]}


class SourceInconsistenciesTests(unittest.TestCase):
    def test_workflow_excerpt_is_declared_for_its_table(self):
        excerpt = {'axis': '説明', 'basis': '内訳の行に金額が印字されていない'}
        with patch('ingestion.generic.layout_settings.load', return_value=None):
            self.assertEqual(declared_for(document(excerpt), 'general-initial'),
                             [{'excerpt': True, 'axis': '説明', 'basis': '内訳の行に金額が印字されていない'}])
            self.assertEqual(declared_for(document(excerpt), 'other-table'), [])

    def test_no_excerpt_without_a_workflow_excerpt(self):
        layout = {'schema_version': 1,
                  'source_inconsistencies': [{'table_id': 'general-initial', 'page': 49, 'axis': '説明',
                                              'parent': {'code': '1', 'name': '議会庶務事務'},
                                              'printed': 9582, 'children_sum': 90, 'difference': -9492,
                                              'basis': '内訳の行に金額が印字されていない'}]}
        with patch('ingestion.generic.layout_settings.load', return_value=layout):
            self.assertEqual(declared_for(document(), 'general-initial'), layout['source_inconsistencies'])
            self.assertEqual(declared_for(document(), 'other-table'), [])


if __name__ == '__main__':
    unittest.main()
