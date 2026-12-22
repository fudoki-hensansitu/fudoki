from __future__ import annotations

import csv
from functools import cache
from pathlib import Path
import re

from ingestion.generic.observe import Page, Word

FINGERPRINT_RESOURCES = ['ingestion/lib/text_repairs.csv']
REPAIRS = Path(__file__).resolve().parents[4] / FINGERPRINT_RESOURCES[0]


@cache
def rules() -> tuple[tuple[str, str, re.Pattern | None], ...]:
    with REPAIRS.open() as stream:
        return tuple((row['wrong'], row['right'], re.compile(row['context']) if row['context'] else None)
                     for row in csv.DictReader(stream))


def repaired(text: str) -> str:
    for wrong, right, context in rules():
        if wrong not in text:
            continue
        if context is None:
            text = text.replace(wrong, right)
            continue
        spans = [found.span() for found in context.finditer(text)]
        text = re.sub(re.escape(wrong), lambda found: right if any(
            start <= found.start() and found.end() <= end for start, end in spans) else wrong, text)
    return text


def apply(page: Page) -> None:
    page.words = [word if (text := repaired(word.text)) == word.text else Word(text, word.x0, word.y0, word.x1, word.y1)
                  for word in page.words]
