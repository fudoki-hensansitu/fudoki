import re

SCOPE = 'document'
OPTIONS = {'const': True}

GLUED = re.compile(r'([0-9]{1,2})(?:[.．]|(?=[\u3040-\u30ff\u4e00-\u9fff]|[A-Z]{2,}[\u3040-\u30ff\u4e00-\u9fff]))')


def digits(glyph) -> str:
    found = GLUED.match(glyph.text)
    return found.group(1) if found else glyph.text


def digit_width(glyph) -> float:
    return (glyph.y1 - glyph.y0) / 2
