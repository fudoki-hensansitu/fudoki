import re

SCOPE = 'document'
OPTIONS = {'const': True}
GAP = 6


def _bare(value: str, amounted: bool) -> bool:
    return bool(value) and not amounted and not re.search(r'[0-9０-９]', value)


def _under(upper, lower) -> bool:
    return upper[0].page == lower[0].page and 0 <= min(g.y0 for g in lower) - max(g.y1 for g in upper) <= GAP


def assign(entries: list) -> list:
    found = [e[0] for e in entries]
    for i, (title, value, glyphs, amounted) in enumerate(entries):
        if title is not None or not _bare(value, amounted):
            continue
        above = entries[i - 1] if i else None
        below = entries[i + 1] if i + 1 < len(entries) else None
        if above is not None and found[i - 1] is not None and found[i - 1][0] == '款' and _under(above[2], glyphs):
            found[i] = ('項', None, value)
        elif below is not None and below[0] is None and _bare(below[1], below[3]) and _under(glyphs, below[2]):
            found[i] = ('款', None, value)
    return found
