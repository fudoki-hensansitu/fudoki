SCOPE = 'axis'
OPTIONS = {'oneOf': [{'type': 'string', 'minLength': 1}, {
    'type': 'object', 'additionalProperties': False, 'required': ['column', 'carry'],
    'properties': {'column': {'type': 'string', 'minLength': 1}, 'carry': {'const': True}}}]}


def column_of(value) -> str:
    return value if isinstance(value, str) else value['column']


def carries(value) -> bool:
    return isinstance(value, dict) and value.get('carry') is True


def printed(item, logical, header: str) -> str | None:
    band = next((b for b in logical.bands if '／'.join(b.header) == header and b.page == item.page), None)
    if band is None or not item.lines:
        return None
    first = item.lines[0]
    top, bottom = min(g.y0 for g in first), max(g.y1 for g in first)
    starts = sorted((g for g in band.words if top - 1 <= g.y0 <= bottom), key=lambda g: g.x0)
    if not starts:
        return None
    words = list(starts)
    if len(starts) == 1 and len(starts[0].text) == 1:
        head, below = starts[0], sorted((g for g in band.words if g.y0 > starts[0].y0), key=lambda g: g.y0)
        for glyph in below:
            if len(glyph.text) != 1 or abs(glyph.x0 - head.x0) > 3 or glyph.y0 - words[-1].y1 > head.y1 - head.y0:
                break
            words.append(glyph)
    return ''.join(g.text for g in words).replace(' ', '').replace('\u3000', '') or None


def named(item, department: str | None) -> str:
    if not department or not item.name or department in item.name:
        return item.name
    return f'{item.name}【{department}】'
