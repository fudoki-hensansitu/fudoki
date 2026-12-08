import re

from ingestion.generic.layout import normalize

SCOPE = 'document'
OPTIONS = {'type': 'object', 'additionalProperties': False, 'required': ['columns'],
           'properties': {'columns': {'type': 'integer', 'minimum': 1}}}
WIDE = 50
HEAD_ROW = 20
HEADINGS = {'款', '項', '目', '款項', '款項目', '科目'}

AMOUNT = re.compile(r'△?[0-9]{1,3}(,[0-9]{3})+|0')


def dropped(words: list, detected, value: dict) -> list:
    tallest = max((v.end - v.start for v in detected.vertical), default=0)
    long = sorted({round(v.position, 1) for v in detected.vertical if v.end - v.start >= .5 * tallest})
    edges = [x for x in long[1:] if x - long[0] >= WIDE] if long else []
    if not edges:
        return words
    edge = edges[0]
    after = long[long.index(edge) + value['columns']] if long.index(edge) + value['columns'] < len(long) else detected.width
    heads = [w for w in words if w.x1 <= edge + 1 and normalize(w.text) in HEADINGS]
    if not heads:
        return words
    first_row = min(w.y0 for w in heads) + HEAD_ROW
    top = max(w.y1 for w in heads if w.y0 <= first_row)
    amounts = [w.y0 for w in words if edge < w.x0 and w.x1 <= after + 1
               and w.y0 > top and AMOUNT.fullmatch(normalize(w.text))]
    first = min(amounts, default=detected.height)
    repeat = [w for w in words if w.x1 <= edge + 1 and top < (w.y0 + w.y1) / 2 and w.y1 < first]
    return [w for w in words if w not in repeat]
