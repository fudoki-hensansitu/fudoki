SCOPE = 'document'
SHORT = 40
OPTIONS = {'const': True}
LOST_END = 6


def bottom(page, frame: list, middle: list, horizontals: list, bottom: float) -> float:
    from ingestion.generic.layout import _covers
    most = lambda h: sum(1 for m in middle if _covers(h, m)) >= max(2, .6 * len(middle))
    sides = min(max((r.y1 for r in page.rules if r.vertical and abs(r.x0 - x) <= 3), default=bottom)
                for x in (frame[0], frame[-1]))
    closing = [h for h in horizontals if abs(h.y0 - sides) <= 4 and most(h)]
    if not closing:
        near = [h for h in horizontals if abs(h.y0 - sides) <= 4]
        if sum(1 for m in middle if any(_covers(h, m) for h in near)) >= max(2, .6 * len(middle)):
            closing = near
    if sides - bottom > SHORT and closing and not any(bottom < h.y0 < sides - 4 and all(_covers(h, m) for m in middle)
                                                      for h in horizontals):
        return max(h.y0 for h in closing)
    return bottom


def header_bottom(horizontals: list, frame, reach: float, first: float) -> float | None:
    x0, x1, top, _, _ = frame
    wide = [h.y0 for h in horizontals if h.x0 <= x0 + reach and h.x1 - x0 >= .6 * (x1 - x0) and top + 1 < h.y0 <= first + 1]
    if not wide:
        wide = [h.y0 for h in horizontals if h.x0 <= x0 + LOST_END and h.x1 - x0 >= .6 * (x1 - x0) and top + 1 < h.y0 <= first + 1]
    return max(wide) if wide else None


def top(page, frame: list, middle: list, horizontals: list, top: float) -> float:
    from ingestion.generic.layout import _covers
    most = lambda h: sum(1 for m in middle if _covers(h, m)) >= max(2, .6 * len(middle))
    sides = max(min((r.y0 for r in page.rules if r.vertical and abs(r.x0 - x) <= 3), default=top)
                for x in (frame[0], frame[-1]))
    opening = [h for h in horizontals if abs(h.y0 - sides) <= 4 and most(h)]
    from ingestion.generic.patterns import document_quirk
    short = (headers := document_quirk('short_frame_headers')) is not None and headers.module.HEADER or SHORT
    if top - sides > short and opening and not any(sides + 4 < h.y0 < top and all(_covers(h, m) for m in middle)
                                                   for h in horizontals):
        return min(h.y0 for h in opening)
    return top
