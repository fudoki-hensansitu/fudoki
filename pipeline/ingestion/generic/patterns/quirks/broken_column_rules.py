SCOPE = 'document'
OPTIONS = {'const': True}

ROW = 20


def repaired(page, spread: dict | None, header: dict | None):
    from dataclasses import replace
    from ingestion.generic.layout import _frames, _header_bottom, _joined
    from ingestion.generic.patterns import document_quirk
    horizontals = _joined([r for r in page.rules if not r.vertical])
    verticals = [r for r in page.rules if r.vertical]
    one_row = document_quirk('one_row_header') is not None
    for frame in _frames(page, spread, bool((header or {}).get('staircase')), bool((header or {}).get('open_frame'))):
        verticals = extend(verticals, horizontals, frame, _header_bottom(page, frame, one_row))
    return replace(page, rules=[r for r in page.rules if not r.vertical] + verticals)


def extend(verticals: list, horizontals: list, frame, header_bottom: float) -> list:
    from dataclasses import replace
    x0, x1, top, bottom, _ = frame
    crossing = lambda h, x: h.x0 < x - 2 and h.x1 > x + 2
    inside = lambda r: x0 + 3 < r.x0 < x1 - 3
    at = lambda r: [v for v in verticals if abs(v.x0 - r.x0) <= 2 and v is not r]
    added = []
    for rule in verticals:
        if not inside(rule):
            continue
        if header_bottom + 3 < rule.y0 <= header_bottom + ROW:
            if any(v.y0 < header_bottom and v.y1 > header_bottom - 3 for v in at(rule)):
                continue
            if not any(abs(h.y0 - rule.y0) <= 2 and crossing(h, rule.x0) for h in horizontals):
                continue
            above = [h.y0 for h in horizontals if top + 1 < h.y0 < header_bottom - 3 and crossing(h, rule.x0)]
            if above:
                added.append(replace(rule, y0=max(above), y1=header_bottom))
        elif rule.y0 < header_bottom - 3 and abs(rule.y1 - header_bottom) <= 3 and bottom - header_bottom > 2 * ROW:
            if not any(v.y1 > header_bottom + 3 for v in at(rule)):
                added.append(replace(rule, y0=header_bottom, y1=bottom))
    return verticals + added
