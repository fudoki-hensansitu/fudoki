import re

from ingestion.generic.layout import normalize, text

SCOPE = 'document'
OPTIONS = {'const': True}

BARE_CODE = re.compile(r'[0-9]{1,4}')


def apart(previous, glyph, band: int) -> bool:
    level, before = previous
    return (band > level and BARE_CODE.fullmatch(normalize(text(before))) is not None
            and glyph.x0 - before[-1].x1 > glyph.y1 - glyph.y0)


def codeless(band: int, piece, pieces) -> bool:
    index = next((i for i, (_, other) in enumerate(pieces) if other is piece), 0)
    if index == 0:
        return False
    level, before = pieces[index - 1]
    return level < band and BARE_CODE.fullmatch(normalize(text(before))) is not None
