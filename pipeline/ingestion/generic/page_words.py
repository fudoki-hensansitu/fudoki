from __future__ import annotations

import re
import subprocess
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from statistics import median

from ingestion.generic import pdf_words
from ingestion.lib import poppler

SAME_LINE = 0.5
JOIN_GAP = 0.3


@dataclass(frozen=True)
class Word:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float


@dataclass(frozen=True)
class Page:
    number: int
    width: float
    height: float
    words: list[Word]


def page_count(pdf: Path) -> int:
    out = subprocess.run(['pdfinfo', str(pdf)], check=True, capture_output=True, text=True).stdout
    found = re.search(r'^Pages:\s+(\d+)', out, re.M)
    if not found:
        raise ValueError(f'頁数を読めない: {pdf}')
    return int(found.group(1))


def pages(pdf: Path) -> list[Page]:
    poppler.require()
    count = page_count(pdf)
    if count == 0:
        return []
    observed = pdf_words.words(pdf, 1, count)
    out = []
    for number in range(1, count + 1):
        width, height, items = observed[number]
        items = pdf_words.drop_hidden_copies(pdf, number, width, items)
        out.append(Page(number, width, height, [Word(w.text, w.x0, w.y0, w.x1, w.y1) for w in items]))
    return out


def wide(c: str) -> bool:
    return unicodedata.east_asian_width(c) in 'WF'


def rows(words: list[Word]) -> tuple[float, list[list[Word]]]:
    if not words:
        return 0.0, []
    height = median(w.y1 - w.y0 for w in words)
    out: list[tuple[float, list[Word]]] = []
    for w in sorted(words, key=lambda w: ((w.y0 + w.y1) / 2, w.x0)):
        center = (w.y0 + w.y1) / 2
        if out and abs(center - out[-1][0]) <= height * SAME_LINE:
            out[-1][1].append(w)
        else:
            out.append((center, [w]))
    return height, [sorted(row, key=lambda w: w.x0) for _, row in out]


def joins(previous: Word, word: Word, height: float) -> bool:
    gap = word.x0 - previous.x1
    return gap <= 0 or (gap < height * JOIN_GAP and (wide(previous.text[-1]) or wide(word.text[0])))


def lines(page: Page) -> list[str]:
    height, grouped = rows(page.words)
    out = []
    for row in grouped:
        text = row[0].text
        for previous, word in zip(row, row[1:]):
            text += ('' if joins(previous, word, height) else ' ') + word.text
        out.append(text)
    return out
