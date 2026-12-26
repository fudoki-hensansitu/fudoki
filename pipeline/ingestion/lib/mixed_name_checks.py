from __future__ import annotations

import re

from ingestion.generic.layout import normalize

CODE = re.compile(r'^(?:[0-9]{6,}|[0-9]{1,3}(?:,[0-9]{3}){2,})(?=[^0-9,円])')
HEAD_COUNT = re.compile(r'[0-9]人(?:\([0-9]+(?:,[0-9]{3})*人\))?※?$')
CODES_LEFT = frozenset({'132276'})
HEAD_COUNTS_LEFT = frozenset({
    '072087', '092029', '092037', '092088', '130001', '131024', '131041', '131059', '131067', '131083', '131091',
    '131113', '131199', '131202', '131211', '131229', '131237', '132012', '132021', '132047', '132055', '132080',
    '132101', '132128', '132152', '132187', '132195', '132217', '132241', '132292', '133035'})


def check_names(document: dict, table_id: str, nodes: list[dict]) -> None:
    jurisdiction = document['target']['jurisdiction']
    for pattern, left, printed in ((CODE, CODES_LEFT, 'a project code before the name'),
                                   (HEAD_COUNT, HEAD_COUNTS_LEFT, 'a head count after the name')):
        if jurisdiction not in left and (found := mixed_names(nodes, pattern)):
            raise ValueError(f'{table_id}: {len(found)} names hold {printed}: '
                             + '・'.join(f'{page}頁 {name}' for page, name in found[:20])
                             + '; read the print, then take it out of the name (code_text, department_text, '
                               'coded_department_line, trailing_head_counts)')


def mixed_names(nodes: list[dict], pattern: re.Pattern[str]) -> list[tuple[int, str]]:
    return sorted({(node.get('physical_page') or 0, name) for node in nodes
                   if node['axis_header'] != '注記' and (name := normalize(node.get('name_text') or '')) and pattern.search(name)})
