import re

from ingestion.generic.layout import normalize, text
from shared.amount import number

SCOPE = 'document'
OPTIONS = {'const': True}
LETTERS = 'CcＣ一'
GLUED = re.compile(r'(.*[^0-9,△▲CcＣ一])([CcＣ一]?)([△▲]?[0-9]{1,3}(?:,[0-9]{3})*)[)）]')


def head(glyphs: list, letter: str) -> list:
    return glyphs[:-1] if glyphs and glyphs[-1].text == '一' and not letter else glyphs


def glued(glyphs: list):
    from ingestion.generic.tree import _cut
    shown = normalize(text(glyphs))
    found = GLUED.fullmatch(text(glyphs))
    if not found or shown.count('(') >= shown.count(')'):
        return None
    name, tail = _cut(glyphs, len(found.group(1)))
    tail = _cut(tail, len(found.group(2)))[1]
    tail = _cut(tail, len(found.group(3)))[0]
    return (name, [tail]) if name and number(normalize(text(tail))) is not None else None
