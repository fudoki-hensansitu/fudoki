from __future__ import annotations

import json
from pathlib import Path

CSV_CONVERTER = 'fiscal/layouts/csv/convert.py'


DBT = Path(__file__).resolve().parents[1]
PIPELINE = DBT.parent

EXCLUDE: dict[tuple[str, str], str] = {
    ('132071', 'akishima-enterprise-expenditure-revenue-detail'):
        'public enterprise account without kan/kou/moku numbers',
    ('132071', 'akishima-enterprise-expenditure-capital-detail'):
        'public enterprise account without kan/kou/moku numbers',
    ('132012', 'sewer-revenue-expenditure-detail'):
        'public enterprise account without kan/kou/moku numbers',
    ('132063', 'racing-expenditure'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132063', 'sewerage-expenditure'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132233', 'sewer-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132276', 'water-revenue-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132276', 'water-capital-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132276', 'sewer-revenue-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132276', 'sewer-capital-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132021', 'sewer-revenue-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132021', 'sewer-capital-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132039', 'water-revenue-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132039', 'water-capital-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132195', 'sewer-revenue-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132195', 'sewer-capital-expenditure-detail'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132101', 'expenditure-settlement-6'):
        'public enterprise report whose kan/kou carry no separate numbers',
    ('132101', 'expenditure-settlement-12'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
    ('132101', 'expenditure-settlement-17'):
        'public enterprise account whose revenue and capital statements both open with 款 1 under different names',
}

EXCLUDE_YEAR: dict[tuple[str, int, str, str], str] = {}

def relation_name(jurisdiction: str, fiscal_year: int, document_kind: str, table_id: str,
                  direction: str = 'expenditure') -> str:
    infix = '' if direction == 'expenditure' else f'_{direction}__'
    return f'j{jurisdiction}_{fiscal_year}_{document_kind}_{infix}' + table_id.replace('-', '_')


def collect() -> list[dict]:
    entries = []
    patterns = ('*/*/settlement/expenditure.json', '*/*/initial/expenditure.json',
                '*/*/settlement/revenue.json', '*/*/initial/revenue.json')
    manifests = sorted({p for pattern in patterns
                        for p in (PIPELINE / 'ingestion/fiscal/jurisdictions').glob(pattern)})
    for path in manifests:
        document = json.loads(path.read_text())
        conversions = {c['id']: c for c in document['conversions']}
        target = document['target']
        direction = document['direction']
        declared_tables = [{'table_id': table['table_id'], 'conversion_id': conversion['id'],
                            'csv': conversion['converter'] == CSV_CONVERTER}
                           for conversion in document['conversions'] for table in conversion['expected_tables']]
        for table in declared_tables:
            if direction == 'revenue' and table['csv']:
                continue
            if direction == 'expenditure' and ((target['jurisdiction'], table['table_id']) in EXCLUDE or (
                    target['jurisdiction'], target['fiscal_year'], target['document_kind'], table['table_id']) in EXCLUDE_YEAR):
                continue
            prefix = relation_name(target['jurisdiction'], target['fiscal_year'], target['document_kind'], table['table_id'],
                                   direction)
            meta = {'jurisdiction': target['jurisdiction'], 'fiscal_year': target['fiscal_year'],
                    'document_kind': target['document_kind'], 'direction': direction,
                    'table_id': table['table_id']}
            if not table['csv']:
                for kind in ('nodes', 'amounts'):
                    entries.append({'name': f'{prefix}_{kind}', 'source': 'fiscal_pdf',
                                    'meta': {**meta, 'kind': kind}})
            else:
                options = conversions[table['conversion_id']]['options']
                if direction == 'expenditure' and not {'amount_column', 'amount_unit'} <= options.keys():
                    raise ValueError(f"Expenditure CSV conversion must declare amount_column and amount_unit: {path}")
                declared = {k: options[k] for k in ('amount_column', 'amount_unit') if k in options}
                entries.append({'name': prefix, 'source': 'fiscal_csv', 'meta': {**meta, **declared}})
    entries.sort(key=lambda e: e['name'])
    return entries


def declarations() -> list[dict]:
    collected = collect()
    return [{'name': name, 'tables': [{k: v for k, v in e.items() if k != 'source'}
                                      for e in collected if e['source'] == name]}
            for name in ('fiscal_pdf', 'fiscal_csv')]
