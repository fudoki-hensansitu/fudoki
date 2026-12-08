from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {'oneOf': [{'const': True}, {
    'type': 'object', 'additionalProperties': False, 'required': ['blank'],
    'properties': {'blank': {'type': 'number', 'exclusiveMinimum': 0, 'maximum': .8}}}]}
BLANK = .8


def _height(line) -> float:
    return max(g.y1 - g.y0 for g in line)


def _top(line) -> float:
    return min(g.y0 for g in line)


def _apart(upper, lower, blank: float = BLANK) -> bool:
    return min(g.y0 for g in lower) - max(g.y1 for g in upper) > blank * _height(upper)


def regroup(items: list, value=True) -> list:
    blank = value['blank'] if isinstance(value, dict) else BLANK
    joined = []
    for item in items:
        above = joined[-1] if joined else None
        if (above is not None and item.code is not None and above.code is None and not above.amounts and above.role == 'node'
                and above.page == item.page and above.lines and item.lines
                and not _apart(max(above.lines, key=_top), min(item.lines, key=_top), blank)):
            item.lines, item.name = item.lines + above.lines, above.name + item.name
            joined[-1] = item
            continue
        joined.append(item)
    items = joined
    for above, item in zip(items, items[1:]):
        if item.code is None or above.page != item.page or len(above.lines) < 2 or not item.lines:
            continue
        upper = sorted(above.lines, key=_top)
        if _apart(upper[-1], min(item.lines, key=_top), blank):
            continue
        cut = next((i for i in range(len(upper) - 1, 0, -1) if _apart(upper[i - 1], upper[i], blank)), None)
        if cut is None:
            continue
        moved = ''.join(normalize(text(line)) for line in upper[cut:])
        if not moved or not above.name.endswith(moved):
            continue
        above.lines = [line for line in above.lines if not any(line is m for m in upper[cut:])]
        item.lines = item.lines + upper[cut:]
        above.name, item.name = above.name[:-len(moved)], moved + item.name
    for item in items:
        numbered = next((line for line in item.lines if line and item.code is not None
                         and normalize(line[0].text).startswith(item.code)), None)
        if numbered is not None and numbered is not item.lines[0]:
            item.lines = [numbered] + [line for line in item.lines if line is not numbered]
    return items
