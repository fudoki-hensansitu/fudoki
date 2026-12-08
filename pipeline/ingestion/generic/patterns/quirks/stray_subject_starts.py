from ingestion.generic.layout import SUBJECT_LEVELS

SCOPE = 'document'
OPTIONS = {'const': True}


def fold(levels: list[list[float]]) -> list[list[float]]:
    levels = list(levels)
    while len(levels) > len(SUBJECT_LEVELS):
        levels.remove(min(levels, key=len))
    return levels
