import re

SCOPE = 'document'
OPTIONS = {'type': 'number', 'exclusiveMinimum': 0.6, 'maximum': 1.5}

WIDE = str.maketrans('０１２３４５６７８９，', '0123456789,')


def half_width(word):
    shown = re.sub(r'\s+', '', word.text.translate(WIDE))
    if shown and re.fullmatch(r'[0-9,]+', shown):
        return type(word)(shown, word.x0, word.y0, word.x1, word.y1)
    return word
