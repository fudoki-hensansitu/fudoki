import re

from ingestion.generic.observe import Page, Word

SCOPE = 'document'
OPTIONS = {'const': True}

DELTAS = 'Δ∆'
DELTA = re.compile(f'[{DELTAS}](?=[0-9,]|$)')


def replace(page: Page) -> None:
    page.words = [Word(DELTA.sub('△', word.text), word.x0, word.y0, word.x1, word.y1)
                  if any(c in word.text for c in DELTAS) else word for word in page.words]
