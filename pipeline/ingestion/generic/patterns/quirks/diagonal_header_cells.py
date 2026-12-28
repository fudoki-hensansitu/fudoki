SCOPE = 'document'
OPTIONS = {'const': True}

END_TOLERANCE = 3.0
START_AFTER = 3.0
START_WITHIN = 25.0
MAX_SHIFT = 40.0


def adjust(header_cells, page, frame, header_bottom):
    x0, x1, *_ = frame
    verticals = [r for r in page.rules if r.vertical and x0 - 3 <= r.x0 <= x1 + 3]
    ending = [r for r in verticals
              if abs(r.y1 - header_bottom) <= END_TOLERANCE and r.y0 < header_bottom - END_TOLERANCE]
    starting = [r for r in verticals
                if header_bottom + START_AFTER <= r.y0 <= header_bottom + START_WITHIN]
    continues = lambda x: any(abs(r.x0 - x) <= 3 and r.y0 <= header_bottom
                              and r.y1 > header_bottom + START_AFTER for r in verticals)
    mapping, used = {}, set()
    for rule in ending:
        if continues(rule.x0):
            continue
        near = [b for b in starting
                if 3 < abs(b.x0 - rule.x0) <= MAX_SHIFT and b.x0 not in used]
        if not near:
            continue
        target = min(near, key=lambda b: abs(b.x0 - rule.x0))
        mapping[rule.x0] = target.x0
        used.add(target.x0)
    if not mapping:
        return header_cells
    shifted = lambda x: next((to for at, to in mapping.items() if abs(at - x) <= 1), x)
    adjusted = []
    for (left, right, upper, lower), text in header_cells:
        moved_left, moved_right = shifted(left), shifted(right)
        if moved_left >= moved_right:
            adjusted.append(((left, right, upper, lower), text))
        else:
            adjusted.append(((moved_left, moved_right, upper, lower), text))
    return adjusted
