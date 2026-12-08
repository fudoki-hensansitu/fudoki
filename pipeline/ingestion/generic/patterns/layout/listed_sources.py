import re

from ingestion.generic import layout
from ingestion.generic.layout import is_amount, lines, normalize
from ingestion.generic.observe import Word
from ingestion.generic.patterns.layout.running_titles import Carried

LISTED = re.compile(r'^([△▲]?[0-9]{1,3}(?:,[0-9]{3})*)(、.+)$')


def split_listed(words: list[Word]) -> list[Word]:
    result = []
    for word in words:
        found = LISTED.match(word.text)
        if not found:
            result.append(word)
            continue
        width = (word.x1 - word.x0) / len(word.text)
        cut = word.x0 + len(found.group(1)) * width
        result.append(Word(found.group(1), word.x0, word.y0, cut, word.y1))
        result.append(Word(found.group(2), cut, word.y0, word.x1, word.y1))
    return result


STEP = 4


def source_lines(words: list) -> list:
    result = []
    for line in lines(words):
        moved = 0
        for index, word in enumerate(line):
            if index and normalize(word.text).startswith('、') and is_amount(normalize(line[index - 1].text)):
                moved += 1
            if moved:
                word = Carried(word.text, word.x0, word.y0 + STEP * moved, word.x1, word.y1 + STEP * moved,
                               word.page, word.offset, word.original)
            result.append(word)
    return result


def read(pages, **options):
    for page in pages:
        page.words = split_listed(page.words)
    logicals = layout.logical_pages(pages, **options)
    for logical in logicals:
        for band in logical.bands:
            if band.kind == 'label':
                band.words = source_lines(band.words)
    return logicals
