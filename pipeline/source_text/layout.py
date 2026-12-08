from __future__ import annotations

from pathlib import Path
from statistics import median

from ingestion.generic import page_words

GUTTER_RANGE = (0.35, 0.65)
GUTTER_MIN = 0.01
GUTTER_SIDE_MIN = 0.15
GUTTER_SHARED_ROWS_MAX = 0.9
SHARED_ROW = 0.6

Word = tuple[float, float, float, float, str]


def page_texts(path: Path) -> list[str]:
    return [page_text(p.width, p.height, [(w.x0, w.y0, w.x1, w.y1, w.text) for w in p.words]) for p in page_words.pages(path)]


def page_text(width: float, height: float, words: list[Word]) -> str:
    if not words:
        return ''
    split = gutter(width, words) if width > height else None
    columns = [words] if split is None else [[w for w in words if w[2] <= split], [w for w in words if w[2] > split]]
    return '\n\n'.join('\n'.join(lines(c)) for c in columns if c).strip('\n')


def gutter(width: float, words: list[Word]) -> float | None:
    low, high = width * GUTTER_RANGE[0], width * GUTTER_RANGE[1]
    spans = sorted((w[0], w[2]) for w in words if w[2] > low and w[0] < high)
    best: tuple[float, float] | None = None
    edge = low
    for x0, x1 in [*spans, (high, high)]:
        if x0 - edge > (best[1] - best[0] if best else 0):
            best = (edge, x0)
        edge = max(edge, x1)
    if not best or best[1] - best[0] < width * GUTTER_MIN:
        return None
    middle = (best[0] + best[1]) / 2
    left = sum(1 for w in words if w[2] <= middle)
    if not GUTTER_SIDE_MIN <= left / len(words) <= 1 - GUTTER_SIDE_MIN:
        return None
    if shared_rows(words, middle) >= GUTTER_SHARED_ROWS_MAX:
        return None
    return middle


def shared_rows(words: list[Word], split: float) -> float:
    height = median(w[3] - w[1] for w in words)
    left = [(w[1] + w[3]) / 2 for w in words if w[2] <= split]
    right = [(w[1] + w[3]) / 2 for w in words if w[2] > split]
    matched = sum(1 for center in right if any(abs(center - l) <= height * SHARED_ROW for l in left))
    return matched / len(right) if right else 0.0


def display_width(text: str) -> int:
    return sum(2 if page_words.wide(c) else 1 for c in text)


def lines(column: list[Word]) -> list[str]:
    if not column:
        return []
    left = min(w[0] for w in column)
    height, grouped = page_words.rows([page_words.Word(t, x0, y0, x1, y1) for x0, y0, x1, y1, t in column])
    out = []
    for row in grouped:
        text = ''
        previous: page_words.Word | None = None
        for w in row:
            if previous is not None and page_words.joins(previous, w, height):
                text += w.text
            else:
                pad = round((w.x0 - left) / (height / 2)) - display_width(text)
                text += ' ' * max(pad, 1 if text else 0) + w.text
            previous = w
        out.append(text.rstrip())
    return out


def main(argv: list[str]) -> int:
    import argparse

    parser = argparse.ArgumentParser(description='PDF の頁の文字を、marts に入れるときと同じ組み方で表示する（抜き出しの目視の確認用）')
    parser.add_argument('pdf', type=Path)
    parser.add_argument('pages', nargs='*', type=int, help='物理頁（1始まり）。省略すると最初の3頁')
    args = parser.parse_args(argv)
    texts = page_texts(args.pdf)
    for page in args.pages or range(1, min(3, len(texts)) + 1):
        text = texts[page - 1]
        print(f'=== {page}頁（全{len(texts)}頁、{len(text)}文字）\n{text}\n')
    return 0


if __name__ == '__main__':
    import sys

    sys.exit(main(sys.argv[1:]))
