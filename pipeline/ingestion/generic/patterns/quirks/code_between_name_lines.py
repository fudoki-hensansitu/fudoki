SCOPE = 'document'
OPTIONS = {'const': True}


def _height(item) -> float:
    return max(g.y1 - g.y0 for g in item.lines[0])


def _name_only(item) -> bool:
    return item.role == 'node' and item.code is None and bool(item.name) and not item.amounts and len(item.lines) == 1


def _name_below(item, above) -> str | None:
    if _name_only(item):
        return item.name
    if (item.role == 'node' and item.code is not None and item.code.isdigit() and item.name and not item.amounts
            and abs(item.lines[0][0].x0 - above.lines[0][0].x0) <= 3):
        return item.code + item.name
    return None


def _second_line_start(item, above) -> tuple[float, float, float] | None:
    if len(item.lines) >= 2 and all(g.text.rstrip('.．').isdigit() for g in item.lines[0]):
        return item.lines[1][0].x0, 3, _height(above)
    first = item.lines[0][0]
    rest = first.text[len(item.code):]
    if len(item.lines) == 1 and first.text.startswith(item.code) and rest and not rest[0].isdigit():
        height = first.y1 - first.y0
        return first.x0 + .75 * height, .75 * height, max(height, _height(above))
    return None


def join(items: list) -> list:
    result = []
    index = 0
    while index < len(items):
        item = items[index]
        above = result[-1] if result else None
        below = items[index + 1] if index + 1 < len(items) else None
        if (item.code is not None and not item.name and not item.amounts and item.role == 'node'
                and above is not None and below is not None and _name_only(above)
                and (below_name := _name_below(below, above)) is not None
                and above.page == item.page == below.page
                and abs(above.lines[0][0].x0 - below.lines[0][0].x0) <= 3
                and 0 < item.anchor - above.anchor <= 1.2 * _height(item)
                and 0 < below.anchor - item.anchor <= 1.2 * _height(item)):
            result.pop()
            item.lines = above.lines + item.lines + below.lines
            item.name = above.name + below_name
            result.append(item)
            index += 2
            continue
        start = _second_line_start(item, above) if (item.code is not None and item.name and item.role == 'node'
                                                    and above is not None and _name_only(above)) else None
        if (start is not None and above.page == item.page
                and abs(above.lines[0][0].x0 - start[0]) <= start[1]
                and 0 < item.anchor - above.anchor <= 1.2 * start[2]):
            result.pop()
            item.lines = above.lines + item.lines
            item.name = above.name + item.name
        result.append(item)
        index += 1
    return result
