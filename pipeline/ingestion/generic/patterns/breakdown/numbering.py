from ingestion.generic.layout import Glyph


def number_span(glyph: Glyph) -> tuple[float, float, int]:
    height = glyph.y1 - glyph.y0
    text = glyph.text
    lead = 1 if text[:1] in ('(', '（') else 0
    start = glyph.x0 + (height / 2 if lead and text[0].isascii() else height if lead else 0)
    body = text[lead:]
    digits = len(body) - len(body.lstrip('0123456789０１２３４５６７８９'))
    full = sum(1 for c in body[:digits] if not c.isascii())
    return start, start + (digits - full) * height / 2 + full * height, digits


END_PENALTY = 2.0


def position_gap(number: tuple[float, float, int], anchor: tuple[float, float, int], glyph: Glyph) -> float | None:
    tolerance = .6 * (glyph.y1 - glyph.y0)
    gaps = []
    if abs(number[0] - anchor[0]) <= tolerance:
        gaps.append(abs(number[0] - anchor[0]))
    if abs(number[1] - anchor[1]) <= tolerance and abs(number[2] - anchor[2]) <= 1:
        gaps.append(abs(number[1] - anchor[1]) + END_PENALTY)
    return min(gaps) if gaps else None


def same_position(number: tuple[float, float, int], anchor: tuple[float, float, int], glyph: Glyph) -> bool:
    return position_gap(number, anchor, glyph) is not None


def circled_continuation(number: tuple[float, float, int], matched, circled, glyph: Glyph):
    tolerance = .6 * (glyph.y1 - glyph.y0)
    if matched is not None and abs(number[0] - matched[0]) <= tolerance:
        return None
    fits = [(abs(number[0] - anchor[0]), index, key) for index, (key, anchor) in enumerate(circled)
            if abs(number[0] - anchor[0]) <= tolerance]
    return min(fits)[2] if fits else None


def nearest_position(number: tuple[float, float, int], anchors, glyph: Glyph):
    fits = [(gap, index, key) for index, (key, anchor) in enumerate(anchors)
            if (gap := position_gap(number, anchor, glyph)) is not None]
    return min(fits)[2] if fits else None

