from ingestion.generic.layout import normalize, text
from ingestion.generic.patterns.quirks.marked_subjects import continues, stray

SCOPE = 'document'
OPTIONS = {'const': True}

OPENING = ('(', '（')


def marked(piece) -> bool:
    shown = normalize(text(piece))
    return shown[:1] in OPENING and not stray(piece)
