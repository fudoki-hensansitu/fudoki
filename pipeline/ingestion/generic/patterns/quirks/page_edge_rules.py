from dataclasses import replace

SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {'type': 'number', 'exclusiveMinimum': 0}]}
EDGE = 2.0
SLACK = 2.0
TAB = 100.0


def dropped(found, tall=TAB):
    vertical = [r for r in found.vertical if not (r.start < EDGE and r.end > found.height - EDGE)]
    horizontal = [r for r in found.horizontal if EDGE < r.position < found.height - EDGE]
    long = [r.position for r in vertical if r.end - r.start >= .5 * found.height]
    if long:
        left, right = min(long) - SLACK, max(long) + SLACK
        tab = [r for r in vertical if not left <= r.position <= right and r.end - r.start <= tall]
        vertical = [r for r in vertical if r not in tab]
        reaches = lambda h: any(h.start - SLACK <= t.position <= h.end + SLACK and t.start - SLACK <= h.position <= t.end + SLACK
                                for t in tab)
        horizontal = [replace(r, start=max(r.start, left), end=min(r.end, right)) if reaches(r) else r
                      for r in horizontal if not (reaches(r) and (r.end <= left or r.start >= right))]
    return replace(found, horizontal=tuple(horizontal), vertical=tuple(vertical))


def inside(words, found):
    if not found.vertical:
        return words
    left = min(r.position for r in found.vertical) - SLACK
    right = max(r.position for r in found.vertical) + SLACK
    return [w for w in words if not (w.x1 <= left or w.x0 >= right)]
