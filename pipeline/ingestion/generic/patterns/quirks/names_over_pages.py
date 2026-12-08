import re

from ingestion.generic.layout import normalize

SCOPE = 'axis'
OPTIONS = {'const': True}


def runs_on(previous, first) -> bool:
    if not (previous.role in ('node', 'note') and not previous.amounts and previous.lines
            and first.role == 'node' and first.code is None and first.amounts and first.name and first.lines
            and first.page > previous.page):
        return False
    opening = previous.lines[0]
    if len(opening) < 2 or not re.fullmatch(r'[0-9]+', normalize(opening[0].text)):
        return False
    name_start = opening[1].x0 - opening[1].offset
    start = first.lines[0][0].x0 - first.lines[0][0].offset
    height = first.lines[0][0].y1 - first.lines[0][0].y0
    return abs(start - name_start) <= height / 2
