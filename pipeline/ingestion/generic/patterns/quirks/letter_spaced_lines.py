SCOPE = 'document'
OPTIONS = {'const': True}


def same_line_after(previous, item) -> bool:
    if len(previous.lines) != 1 or not item.lines or not item.lines[0]:
        return False
    before, first = previous.lines[0], item.lines[0][0]
    height = max(g.y1 - g.y0 for g in before)
    overlap = min(first.y1, max(g.y1 for g in before)) - max(first.y0, min(g.y0 for g in before))
    gap = first.x0 - max(g.x1 for g in before)
    return overlap >= (first.y1 - first.y0) / 2 and -1 <= gap <= height


def overlap(height: float) -> float:
    return .2 * height
