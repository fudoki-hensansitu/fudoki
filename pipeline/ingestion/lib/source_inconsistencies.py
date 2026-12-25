from __future__ import annotations

import json


def excerpt_of(document: dict, table_id: str | None) -> dict | None:
    from ingestion.generic.reading import declaration_path
    for conversion in document.get('conversions', ()):
        reading = conversion.get('options', {}).get('workflow', {}).get('reading')
        if reading and table_id in {item['table_id'] for item in conversion['expected_tables']}:
            return json.loads(declaration_path(reading['profile']).read_text()).get('excerpt')
    return None


def workflow_excerpt(document: dict, table_id: str | None) -> dict | None:
    for conversion in document.get('conversions', ()):
        if table_id in {item['table_id'] for item in conversion.get('expected_tables', ())}:
            return (conversion.get('options', {}).get('workflow', {}).get('layout', {})
                    .get('options', {}).get('excerpt'))
    return None


def declared_for(document: dict, table_id: str | None) -> list[dict]:
    from ingestion.generic.layout_settings import load
    layout = load(document['target'], document.get('direction', 'expenditure')) or {}
    found = [entry for entry in layout.get('source_inconsistencies', ()) if entry['table_id'] == table_id]
    excerpt = excerpt_of(document, table_id) or workflow_excerpt(document, table_id)
    return [*found, {'excerpt': True, **excerpt}] if excerpt else found
