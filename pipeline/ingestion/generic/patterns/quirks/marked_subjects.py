from ingestion.generic.layout import normalize, text

SCOPE = 'document'
OPTIONS = {'const': True}

MARKS = ('○', '〇')
BRACKETS = frozenset('()（）')


def marked(piece) -> bool:
    return normalize(text(piece))[:1] in MARKS


def stray(piece) -> bool:
    shown = normalize(text(piece))
    return bool(shown) and set(shown) <= BRACKETS


def continues(token, piece) -> bool:
    height = max(g.y1 - g.y0 for g in token)
    gap = min(g.y0 for g in piece) - max(g.y0 for g in token)
    return 0 < gap <= 1.6 * height and piece[0].x0 >= token[0].x0 - 1 and piece[0].page == token[0].page
