from __future__ import annotations


def declared_for(document: dict, table_id: str | None) -> list[dict]:
    from ingestion.generic.layout_settings import load
    layout = load(document['target'], document.get('direction', 'expenditure')) or {}
    return [entry for entry in layout.get('source_inconsistencies', ()) if entry['table_id'] == table_id]
