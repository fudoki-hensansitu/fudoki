import re

SCOPE = 'document'
OPTIONS = {'enum': [True, 'left']}


def across(word, inside: list[float], side=True):
    from ingestion.generic.layout import _width
    from ingestion.generic.observe import Word
    found = re.match(r'([0-9]{2})(\s*)(.*)$', word.text)
    if found is None:
        return None
    code, space, name = found.groups()
    if name and (re.match(r'[0-9,]', name) or not name.strip()):
        return None
    unit = (word.x1 - word.x0) / sum(_width(c) for c in word.text)
    end = word.x0 + unit * sum(_width(c) for c in code)
    crossing = sorted({round(x, 1) for x in inside if x < end - .5})
    if len(crossing) != 1:
        return None
    pieces = [Word(code, word.x0 if side == 'left' else crossing[0], word.y0, end, word.y1)]
    if name:
        pieces.append(Word(name, end + unit * sum(_width(c) for c in space), word.y0, word.x1, word.y1))
    return pieces
