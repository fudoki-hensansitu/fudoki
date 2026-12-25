import re

import numpy as np

from ingestion.lib import page_image, pdf_rules

SCOPE = 'document'
OPTIONS = {'const': True}
WIDE = 150

MARKED = re.compile(r'[◎○〇●•・]')
LETTER = re.compile(r'[^\W\d_]')


def marked(words: list, pdf, number: int, cuts: list[float]) -> list:
    from ingestion.generic.scan import Word
    image = None
    scale = pdf_rules.DPI / 72
    out = []
    for word in words:
        height = word.y1 - word.y0
        left = max((x for x in cuts if x < word.x0 - .5), default=None)
        right = min((x for x in cuts if x > word.x0 + .5), default=None)
        if (not LETTER.match(word.text[:1]) or MARKED.match(word.text) or left is None or right is None
                or right - left < WIDE
                or word.x0 - left < .8 * height
                or any(w is not word and left < w.x0 < word.x0 and min(w.y1, word.y1) > max(w.y0, word.y0)
                       for w in words)):
            out.append(word)
            continue
        if image is None:
            image = page_image.render(pdf, number) < pdf_rules.DARK
        start = left + 1
        x0, x1 = round(start * scale), round((word.x0 + height) * scale)
        y0, y1 = round((word.y0 + .1 * height) * scale), round((word.y1 - .1 * height) * scale)
        band = image[y0:y1, x0:x1]
        inked = band.any(axis=0) if band.size else np.zeros(0, bool)
        ruled = np.flatnonzero(band.mean(axis=0)[:max(0, round((word.x0 - start) * scale))] >= .65) if band.size else []
        if len(ruled):
            inked[:ruled[-1] + 1] = False
        columns = np.flatnonzero(inked)
        end = max((int(c) for c in columns if (c - columns[0] + 1) / scale <= height and not inked[c + 1:c + 2].any()),
                  default=None) if len(columns) else None
        if end is None or start + columns[0] / scale > word.x0 - .3 * height:
            out.append(word)
            continue
        ink = image[y0:y1, x0 + columns[0]:x0 + end + 1]
        rows = np.flatnonzero(ink.any(axis=1))
        width, tall = (end - columns[0] + 1) / scale, (rows[-1] - rows[0] + 1) / scale
        middle = ink[len(ink) // 2 - 1:len(ink) // 2 + 1, ink.shape[1] // 3:2 * ink.shape[1] // 3]
        if .65 * height <= width <= height and .7 <= tall / width <= 1.4 and middle.size and not middle.all():
            mark = start + columns[0] / scale
            out.append(Word('○' + word.text, float(mark), word.y0, word.x1, word.y1))
        else:
            out.append(word)
    return out
