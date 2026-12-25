SCOPE = 'axis'
OPTIONS = {'const': True}


def reaches(line, edge) -> bool:
    if not line or edge is None:
        return False
    height = line[0].y1 - line[0].y0
    return max(g.x1 for g in line) >= edge - height / 2


def falls_short(line, edge) -> bool:
    if not line or edge is None:
        return False
    height = line[0].y1 - line[0].y0
    return max(g.x1 for g in line) < edge - 2 * height
