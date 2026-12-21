SCOPE = 'axis'
OPTIONS = {'type': 'string', 'minLength': 1}


def named(item, logical, header: str) -> str:
    band = next((b for b in logical.bands if '／'.join(b.header) == header and b.page == item.page), None)
    if band is None or not item.lines or not item.name:
        return item.name
    first = item.lines[0]
    top, bottom = min(g.y0 for g in first), max(g.y1 for g in first)
    words = sorted((g for g in band.words if top <= (g.y0 + g.y1) / 2 <= bottom), key=lambda g: g.x0)
    department = ''.join(g.text for g in words).strip()
    return f'{item.name}【{department}】' if department else item.name
