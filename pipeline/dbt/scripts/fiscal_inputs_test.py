import json
import unittest

import fiscal_inputs


class FiscalInputsTest(unittest.TestCase):
    def test_every_declared_table_is_collected_or_excluded_with_reason(self):
        names = {e['name'] for e in fiscal_inputs.collect()}
        patterns = ('*/*/settlement/expenditure.json', '*/*/initial/expenditure.json',
                    '*/*/settlement/revenue.json', '*/*/initial/revenue.json')
        manifests = sorted({p for pattern in patterns
                            for p in (fiscal_inputs.PIPELINE / 'ingestion/fiscal/jurisdictions').glob(pattern)})
        self.assertTrue(manifests)
        for path in manifests:
            document = json.loads(path.read_text())
            target, direction = document['target'], document['direction']
            jurisdiction = target['jurisdiction']
            for conversion in document['conversions']:
                csv = conversion['converter'] == fiscal_inputs.CSV_CONVERTER
                for table in conversion['expected_tables']:
                    if direction == 'revenue' and csv:
                        continue
                    entry = fiscal_inputs.relation_name(
                        jurisdiction, target['fiscal_year'], target['document_kind'], table['table_id'], direction)
                    collected = entry in names if csv else entry + '_nodes' in names
                    key = (jurisdiction, table['table_id'])
                    year_key = (jurisdiction, target['fiscal_year'], target['document_kind'], table['table_id'])
                    reason = fiscal_inputs.EXCLUDE.get(key) or fiscal_inputs.EXCLUDE_YEAR.get(year_key)
                    if direction == 'expenditure' and (key in fiscal_inputs.EXCLUDE or year_key in fiscal_inputs.EXCLUDE_YEAR):
                        self.assertTrue(reason, key)
                        self.assertFalse(collected, key)
                    else:
                        self.assertTrue(collected, key)


if __name__ == '__main__':
    unittest.main()
