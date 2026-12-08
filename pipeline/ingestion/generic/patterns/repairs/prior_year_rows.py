from __future__ import annotations

import re

LABEL = re.compile(r'^[４4]年度$')
SAME_LINE = 3.0


def drop(page) -> int:
    dropped = 0
    for label in [w for w in page.words if LABEL.match(w.text)]:
        middle = (label.y0 + label.y1) / 2
        keep = [w for w in page.words
                if not (w.x0 >= label.x0 - 1 and abs((w.y0 + w.y1) / 2 - middle) <= SAME_LINE)]
        dropped += len(page.words) - len(keep)
        page.words = keep
    return dropped
