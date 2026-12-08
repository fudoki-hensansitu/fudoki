import re

from ingestion.generic.layout import normalize

SCOPE = 'document'
OPTIONS = {'const': True}
WIDE = 50

AMOUNT = re.compile(r'△?[0-9]{1,3}(,[0-9]{3})+|0')


def dropped(words: list, detected) -> list:
    long = sorted({round(v.position, 1) for v in detected.vertical if v.end - v.start >= .5 * detected.height})
    units = [w for w in words if normalize(w.text) == '円']
    units = [w for w in units if w.y0 <= min(u.y0 for u in units) + 3] if units else units
    edges = [x for x in long[1:] if x - long[0] >= WIDE] if long else []
    if not edges or not units:
        return words
    edge, top = edges[0], max(w.y1 for w in units)
    after = edges[1] if len(edges) > 1 else detected.width
    amounts = [w.y0 for w in words if edge < w.x0 and w.x1 <= after + 1
               and w.y0 > top and AMOUNT.fullmatch(normalize(w.text))]
    first = min(amounts, default=detected.height)
    repeat = [w for w in words if w.x1 <= edge + 1 and top < (w.y0 + w.y1) / 2 < first - 1]
    if not any(re.search(r'[(（)）]', w.text) for w in repeat):
        return words
    return [w for w in words if w not in repeat]
