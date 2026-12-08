import re

from ingestion.generic import layout
from ingestion.generic.layout import is_amount, normalize

SCOPE = 'document'
OPTIONS = {'const': True}

TOUCHING = 12
LINE = 3


def tail(first: list, bands: list, page: int) -> list:
    top, bottom = min(g.y0 for g in first), max(g.y1 for g in first)
    middle = (top + bottom) / 2
    found = [w for band in bands if band.page == page and not layout._subject(band) for w in band.words
             if abs((w.y0 + w.y1) / 2 - middle) <= LINE and not is_amount(w.text) and not re.search(r'[0-9]', w.text)]
    chain, end = [], max(g.x1 for g in first)
    for word in sorted(found, key=lambda w: w.x0):
        if word.x0 - end > TOUCHING:
            break
        chain.append(word)
        end = max(end, word.x1)
    return chain
