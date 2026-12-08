from ingestion.generic.patterns.quirks.legal_setsu_codes import _legal, _strip

SLACK = 12.0


def _start(item) -> float | None:
    return item.lines[0][0].x0 if item.lines and item.lines[0] else None


def _setsu(code: str, name: str) -> bool:
    legal = {_strip(label): number for label, number in _legal().items()}
    return code.isdigit() and legal.get(_strip(name or '')) == int(code)


def depth(item, initial, order, opened, anchors, prepared):
    open_at = lambda level: opened[level - 1] if len(opened) >= level and opened[level - 1] is not None else None
    if item.code is not None:
        if _setsu(item.code, item.name):
            return 2
        setsu = open_at(2)
        x, there = _start(item), (_start(setsu) if setsu is not None else None)
        if setsu is not None and setsu.code is not None and x is not None and there is not None and x - there >= SLACK:
            return 3
        return 1
    for level in range(len(opened), 0, -1):
        above = open_at(level)
        if above is not None:
            return level if above.code is None and level >= 3 else level + 1
    return 1


def prepare(all_items, levels, depth_of):
    return None
