from __future__ import annotations

import re

from ingestion.generic.layout import normalize

CODE = re.compile(r'(?:[0-9]{3,}|[0-9]{1,3}(?:,[0-9]{3})+)(?=[^0-9,])')
HEADS = re.compile(r'[0-9]人(?:\([0-9]+人\))?※?$')


def mixed_names(nodes: list[dict]) -> list[tuple[int, str]]:
    return sorted({(node.get('physical_page') or 0, name) for node in nodes
                   if node['axis_header'] != '注記' and (name := normalize(node.get('name_text') or ''))
                   and (CODE.match(name) or HEADS.search(name))})
