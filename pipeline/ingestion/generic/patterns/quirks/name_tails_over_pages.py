import re
import unicodedata

SCOPE = 'axis'
OPTIONS = {'const': True}


def halves(text: str) -> int:
    return sum(2 if unicodedata.east_asian_width(c) in 'FWA' else 1 for c in text)


def name_start(previous) -> float:
    first = previous.lines[0][0]
    glued = re.match(r'[(（]?[0-9０-９]+[)）]?(?=[^\x00-\x7f])', first.text)
    if glued is None:
        return previous.indent
    return first.x0 + (first.x1 - first.x0) * halves(glued.group()) / halves(first.text)


def runs_on(previous, first) -> bool:
    if not (previous.role == 'node' and previous.code is not None and previous.lines
            and first.code is None and not first.amounts and first.name and first.lines
            and 0 < first.page - previous.page <= 2):
        return False
    start = first.lines[0][0].x0 - first.lines[0][0].offset
    height = first.lines[0][0].y1 - first.lines[0][0].y0
    return -.5 * height <= start - (name_start(previous) - previous.lines[0][0].offset) <= 1.5 * height
