from ingestion.generic.layout import SUBJECT_LEVELS, normalize, text

SCOPE = 'document'
OPTIONS = {'const': True}
TOTAL = '計'


def wraps(piece, above) -> bool:
    if above is None:
        return False
    start = above[0]
    return piece[0].x0 >= start.x0 + (start.y1 - start.y0) and piece[0].y0 > start.y0 and piece[0].page == start.page


def total(piece) -> bool:
    return normalize(text(piece)) == TOTAL


def heading(piece) -> bool:
    return normalize(text(piece)) in SUBJECT_LEVELS
