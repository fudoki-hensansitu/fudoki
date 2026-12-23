from __future__ import annotations

import json

from ingestion.generic import page_words
from ingestion.lib.ocr_ink import superseded


def pages(data: bytes) -> list[page_words.Page]:
    observation = json.loads(data)
    out = []
    for page in observation['pages']:
        width, height = page['displayed_pdf_size_pt']
        gone = superseded(page)
        words = [page_words.Word(item['raw_text'].replace('·', '・'), *item['bbox_pdf_pt'])
                 for region in page['regions'] for item in region['observations']
                 if item['kind'] == 'region' and item.get('bbox_pdf_pt') and item['raw_text'].strip() and item['id'] not in gone]
        out.append(page_words.Page(page['page_number'], width, height, distinct(words)))
    return out


def distinct(words: list) -> list:
    def area(word) -> float:
        return max(word.x1 - word.x0, 0) * max(word.y1 - word.y0, 0)

    def covered(small, large) -> bool:
        x = min(small.x1, large.x1) - max(small.x0, large.x0)
        y = min(small.y1, large.y1) - max(small.y0, large.y0)
        return x > 0 and y > 0 and x * y >= 0.6 * area(small)

    order = sorted(range(len(words)), key=lambda i: area(words[i]), reverse=True)
    kept: list[int] = []
    for i in order:
        if not any(covered(words[i], words[j]) for j in kept):
            kept.append(i)
    return [words[i] for i in sorted(kept)]


def seamless(words: list) -> list:
    if not words:
        return []
    height, rows = page_words.rows(words)
    out = []
    for row in rows:
        merged = [row[0]]
        for word in row[1:]:
            last = merged[-1]
            text = stitched(last.text, word.text) if last.x1 - word.x0 >= height else None
            if text is None:
                merged.append(word)
            else:
                merged[-1] = page_words.Word(text, last.x0, min(last.y0, word.y0), max(last.x1, word.x1), max(last.y1, word.y1))
        out.extend(merged)
    return out


def stitched(left: str, right: str) -> str | None:
    for cut_left, cut_right in ((0, 0), (0, 1), (1, 0), (1, 1)):
        a, b = left[:len(left) - cut_left], right[cut_right:]
        for size in range(min(len(a), len(b)), 1 if cut_left or cut_right else 0, -1):
            if a.endswith(b[:size]):
                return a + b[size:]
    return None
