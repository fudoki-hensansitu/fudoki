from __future__ import annotations

import re

SCOPE = 'document'
OPTIONS = {'const': True}

GAP = .3
CODE = re.compile(r'[0-9]{1,3}')


def split(pieces: list) -> list[list] | None:
    if len(pieces) < 2 or not CODE.fullmatch(pieces[0].text.strip()):
        return None
    first, second = pieces[0], pieces[1]
    height = max(first.y1 - first.y0, second.y1 - second.y0)
    if second.text[:1].isdigit() or second.x0 - first.x1 < GAP * height:
        return None
    return [pieces[:1], pieces[1:]]
