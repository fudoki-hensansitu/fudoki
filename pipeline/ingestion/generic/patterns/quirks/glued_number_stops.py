import re

SCOPE = 'axis'
OPTIONS = {'const': True}


STOPPED = re.compile(r'([0-9]{1,2})．(?=[０-９])')


def split(raw_text: str) -> tuple[str, str] | None:
    found = STOPPED.match(raw_text)
    return (found.group(1), raw_text[found.end():]) if found else None


def name_start(glyph, prefix: int) -> float | None:
    if glyph.text[prefix:prefix + 1] in ('.', '．'):
        prefix += 1
    head, rest = glyph.text[:prefix], glyph.text[prefix:]
    if head and not rest and head[-1] == '．' and head[:-1].isdigit() and head[:-1].isascii():
        return glyph.x1
    units = lambda text: sum(1 if c.isascii() else 2 for c in text)
    if head in ('.', '．') and rest:
        return glyph.x0 + (glyph.x1 - glyph.x0) * units(head) / units(glyph.text)
    if not head or not rest or not all(c.isdigit() and c.isascii() or c in '.．' for c in head) \
            or not any(c.isdigit() for c in head):
        return None
    return glyph.x0 + (glyph.x1 - glyph.x0) * units(head) / units(glyph.text)
