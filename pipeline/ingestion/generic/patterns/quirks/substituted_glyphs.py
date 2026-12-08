import re
from statistics import median

from ingestion.generic.observe import Page, Word

SCOPE = 'document'
OPTIONS = {'const': True}

RATIO = 2.0
BULLET = re.compile(r'•(?=[0-9,゜]|$)')
FIGURE = re.compile(r'△?[0-9,゜]+|△')


def _joined(words: list[Word]) -> list[Word]:
    hats = [w for w in words if w.text == '^']
    used: set[int] = set()
    out = []
    for word in words:
        if word.text == 'ロ':
            hat = next((h for h in hats if id(h) not in used and h.x0 <= word.x0 and word.x1 <= h.x1
                        and h.y0 <= word.y0 and word.y1 <= h.y1), None)
            if hat is not None:
                used.add(id(hat))
                out.append(Word('合', hat.x0, word.y0, hat.x1, word.y1))
                continue
        out.append(word)
    return [w for w in out if id(w) not in used]


def replace(page: Page) -> None:
    words = []
    for word in _joined(page.words):
        text = BULLET.sub('△', word.text)
        if FIGURE.fullmatch(text):
            text = text.replace('゜', '0')
        words.append(Word(text, word.x0, word.y0, word.x1, word.y1))
    heights = [w.y1 - w.y0 for w in words if FIGURE.fullmatch(w.text)]
    usual = median(heights) if heights else 0
    page.words = [Word(w.text, w.x0, w.y0, w.x1, w.y0 + usual)
                  if usual and (FIGURE.fullmatch(w.text) or w.text == '合') and w.y1 - w.y0 > RATIO * usual else w
                  for w in words]
