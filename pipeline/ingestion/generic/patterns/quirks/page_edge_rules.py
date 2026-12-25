from dataclasses import replace

SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {'type': 'number', 'exclusiveMinimum': 0}, {
    'type': 'object', 'additionalProperties': False, 'minProperties': 1,
    'properties': {
        'tables': {
            'type': 'array', 'minItems': 1,
            'description': 'The band of rows whose rules are read on a page that stacks two tables of different columns '
                           '(福岡県の特別会計の予算: the end of 歳入 above the start of 歳出).',
            'items': {'type': 'object', 'additionalProperties': False, 'required': ['page', 'y_range'], 'properties': {
                'page': {'type': 'integer', 'minimum': 1},
                'y_range': {'type': 'array', 'minItems': 2, 'maxItems': 2, 'items': {'type': 'number', 'minimum': 0}}}}},
        'continued': {
            'type': 'array', 'minItems': 1, 'uniqueItems': True, 'items': {'type': 'integer', 'minimum': 1},
            'description': 'Pages whose first table goes on from the page before under no header, its first row tight to the top rule '
                           '(福岡県の予算の細節), above a table with a header of its own. The last column rule is carried down to the '
                           'next table, so the first table is not taken for a headless note and keeps its row rules.'},
        'moved': {
            'type': 'array', 'minItems': 1,
            'description': 'A page set a little to the side of the page before it, whose header it goes on under. Its column rules are moved '
                           'by this much, so that they meet the columns of that page within the 2pt a carried header allows.',
            'items': {'type': 'object', 'additionalProperties': False, 'required': ['page', 'by'], 'properties': {
                'page': {'type': 'integer', 'minimum': 1}, 'by': {'type': 'number', 'minimum': -2, 'maximum': 2}}}},
        'indents': {
            'type': 'array', 'minItems': 2, 'maxItems': 2, 'items': {'type': 'number', 'minimum': 0},
            'description': 'How far right of a column rule the page draws a short rule that only sets 細節 in from 節 '
                           '(福岡県の予算). It parts no columns: the number of a 節 is printed across its line.'}}}]}
EDGE = 2.0
SLACK = 2.0
TAB = 100.0


def without_indents(found, offset):
    beside = lambda r: any(offset[0] <= r.position - column.position <= offset[1] and column.start - SLACK <= r.start
                           and r.end <= column.end + SLACK for column in found.vertical)
    return replace(found, vertical=tuple(r for r in found.vertical if not beside(r)))


def carried_down(found):
    left, right = min(r.position for r in found.vertical), max(r.position for r in found.vertical)
    column = max((r for r in found.vertical if left + SLACK < r.position < right - SLACK and r.start < found.height / 2),
                 key=lambda r: r.position)
    lower = min((r.start for r in found.vertical if r.start > column.end), default=column.end)
    return replace(found, vertical=tuple(replace(r, end=lower + 1) if r is column else r for r in found.vertical))


def within(found, tables):
    band = next((t['y_range'] for t in tables if t['page'] == found.page), None)
    if band is None:
        return found
    top, bottom = band
    vertical = [replace(r, start=max(r.start, top), end=min(r.end, bottom)) for r in found.vertical
                if min(r.end, bottom) - max(r.start, top) > 1]
    return replace(found, vertical=tuple(vertical), horizontal=tuple(r for r in found.horizontal if top <= r.position <= bottom))


def dropped(found, tall=TAB):
    if isinstance(tall, dict):
        found = within(found, tall.get('tables', ()))
        found = carried_down(found) if found.page in tall.get('continued', ()) else found
        by = next((m['by'] for m in tall.get('moved', ()) if m['page'] == found.page), 0)
        found = replace(found, vertical=tuple(replace(r, position=r.position + by) for r in found.vertical)) if by else found
        return without_indents(found, tall['indents']) if 'indents' in tall else found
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
