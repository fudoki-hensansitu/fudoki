import re

SCOPE = 'document'
OPTIONS = {'type': 'number', 'exclusiveMinimum': 0}

MARKED = re.compile(r'^[0-9]{1,4}\s*[△▲]')


def align(item, shift: float) -> None:
    lead = min(item.glyphs, key=lambda g: g.x0) if item.glyphs else None
    if item.code is not None and lead is not None and MARKED.match(lead.text):
        item.indent += shift
