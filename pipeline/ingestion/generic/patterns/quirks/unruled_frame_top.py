SCOPE = 'document'
OPTIONS = {'const': True}
ABOVE = 4


def top(page, frame: list, top: float) -> float:
    starts = []
    for x in frame:
        rules = [r for r in page.rules if r.vertical and abs(r.x0 - x) <= 3 and r.y1 > top]
        if rules:
            starts.append(min(r.y0 for r in rules))
    above = [y for y in starts if y < top - ABOVE]
    if len(above) >= 2 and len(above) * 2 > len(frame):
        return min(above)
    return top
