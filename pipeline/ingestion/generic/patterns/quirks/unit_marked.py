import re

SCOPE = 'axis'
OPTIONS = {'type': 'string', 'minLength': 1}

AMOUNT = re.compile(r'[△▲]?[0-9]{1,3}(?:,[0-9]{3})*')


def amount_length(shown: str, unit: str) -> int | None:
    if shown.endswith(unit) and AMOUNT.fullmatch(shown[:-len(unit)]):
        return len(shown) - len(unit)
    return None


def marks(logical, run, unit: str) -> bool:
    from ingestion.generic.layout import normalize
    first, last = run[0], run[-1]
    middle = (last.y0 + last.y1) / 2
    for band in logical.bands:
        for glyph in band.words:
            shown = normalize(glyph.text)
            if glyph.page != last.page or abs((glyph.y0 + glyph.y1) / 2 - middle) > 1.5 or not shown.endswith(unit):
                continue
            if abs(glyph.x0 - first.x0) <= .5 or (shown == unit and 0 <= glyph.x0 - last.x1 <= 3):
                return True
    return False
