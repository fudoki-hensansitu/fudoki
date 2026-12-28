from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from pathlib import Path
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

from ingestion.lib.page_image import render


@dataclass(frozen=True)
class Word:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float


def words(pdf: Path, first: int, last: int, character_map: dict[str, str] | None = None) -> dict[int, tuple[float, float, list[Word]]]:
    with tempfile.TemporaryDirectory() as directory:
        output = Path(directory) / 'bbox.html'
        subprocess.run(['pdftotext', '-f', str(first), '-l', str(last), '-bbox', str(pdf), str(output)],
                       check=True)
        source = output.read_text(errors='replace')
        invalid = r'[\x00-\x08\x0b\x0c\x0e-\x1f]'
        source = re.sub(invalid, lambda hit: escape((character_map or {}).get(hit[0], '')), source)
        if (unmapped := (character_map or {}).get('\ufffd')) is not None:
            source = source.replace('\ufffd', escape(unmapped))
        if ideographs := {k: v for k, v in (character_map or {}).items() if '\u3400' <= k <= '\u4dbf'}:
            source = source.translate(str.maketrans(ideographs))
        pages = {}
        for number, page in enumerate(ET.fromstring(source).findall('.//{*}page'), first):
            items = [Word(w.text or '', *(float(w.get(k)) for k in ('xMin', 'yMin', 'xMax', 'yMax')))
                     for w in page.findall('.//{*}word') if (w.text or '').strip()]
            pages[number] = (float(page.get('width')), float(page.get('height')), items)
    if len(pages) != last - first + 1:
        raise ValueError('Poppler returned an incomplete page range')
    return pages


FIGURE = re.compile(r'[\d,，.．△▲+＋\-－−‐―ー%％()（）円千万百億┃│┌┐└┘├┤┬┴┼╋━─═║]*')
RULE = re.compile(r'^[┃│┌┐└┘├┤┬┴┼╋━─═║]+$')
COPIED_TEXT_SHARE = .1
MAX_COPY_DY = 20.0


def _collapse_near_duplicates(items: list[Word]) -> list[Word]:
    kept = []
    for word in items:
        if any(other.text == word.text and abs(other.x0 - word.x0) < 1
               and min(word.y1, other.y1) - max(word.y0, other.y0) > .5 * min(word.y1 - word.y0, other.y1 - other.y0)
               for other in kept):
            continue
        kept.append(word)
    return kept


def _hidden_shift(items: list[Word], width: float, exclude: frozenset | None = None) -> tuple[tuple[float, float], list[tuple[int, int]]] | None:
    best = None
    best_count = 0
    for half in (False, True):
        members = [index for index, word in enumerate(items)
                   if (word.x0 > width / 2) == half and not RULE.fullmatch(word.text)]
        slots = {(items[index].text, round(items[index].y0)) for index in members}
        by_text: dict[str, list[int]] = {}
        for index in members:
            by_text.setdefault(items[index].text, []).append(index)
        shifts = Counter()
        for group in by_text.values():
            ordered = sorted(group, key=lambda i: (items[i].y0, items[i].x0))
            for pos, a in enumerate(ordered):
                for b in ordered[pos + 1:]:
                    dx = items[b].x0 - items[a].x0
                    dy = items[b].y0 - items[a].y0
                    if dy > 30:
                        break
                    if 5 < dx < 80 and abs(dy) < MAX_COPY_DY:
                        shifts[(round(dx, 1), round(dy, 1))] += 1
                    elif abs(dx) < .6 and 5 < dy < MAX_COPY_DY:
                        shifts[(0.0, round(dy, 1))] += 1
        if not shifts:
            continue
        picked = None
        for vector, n in shifts.most_common():
            if exclude and vector in exclude:
                continue
            if n < max(10, .25 * len(slots)):
                break
            picked = (vector, n)
            break
        if picked is None:
            continue
        (shift_x, shift_y), count = picked
        if best is None or count > best_count:
            best = ((shift_x, shift_y), count)
            best_count = count
    if best is None:
        return None
    (shift_x, shift_y), _ = best
    return (shift_x, shift_y), _shift_pairs(items, width, (shift_x, shift_y))


def _shift_pairs(items: list[Word], width: float, vector: tuple[float, float]) -> list[tuple[int, int]]:
    shift_x, shift_y = vector
    pairs = []
    for half in (False, True):
        members = [index for index, word in enumerate(items)
                   if (word.x0 > width / 2) == half and not RULE.fullmatch(word.text)]
        by_text: dict[str, list[int]] = {}
        for index in members:
            by_text.setdefault(items[index].text, []).append(index)
        for group in by_text.values():
            ordered = sorted(group, key=lambda i: (items[i].y0, items[i].x0))
            for pos, a in enumerate(ordered):
                for b in ordered[pos + 1:]:
                    if items[b].y0 - items[a].y0 > shift_y + 1:
                        break
                    if abs(items[b].x0 - items[a].x0 - shift_x) < .6 and abs(items[b].y0 - items[a].y0 - shift_y) < .6:
                        pairs.append((a, b))
    return pairs


def drop_hidden_copies(pdf: Path, number: int, width: float, items: list[Word]) -> list[Word]:
    remaining = _collapse_near_duplicates(items)
    image = None
    tried = set()

    def apply(pairs: list[tuple[int, int]]) -> bool:
        nonlocal remaining, image
        nonfig = sum(not FIGURE.fullmatch(remaining[a].text) for a, _ in pairs)
        if nonfig < COPIED_TEXT_SHARE * len(pairs):
            return False
        if image is None:
            image = render(pdf, number, cropped=False)
        scale = image.shape[1] / width

        def ink(word: Word) -> float:
            region = image[int(word.y0 * scale):int(word.y1 * scale) + 1, int(word.x0 * scale):int(word.x1 * scale) + 1]
            return float((region < 160).mean()) if region.size else 0.
        votes = {False: Counter(), True: Counter()}
        for a, b in pairs:
            difference = ink(remaining[a]) - ink(remaining[b])
            if abs(difference) > .06:
                votes[remaining[a].x0 > width / 2]['first' if difference > 0 else 'second'] += 1
        total_votes = sum(sum(vote.values()) for vote in votes.values())
        if total_votes < .5 * len(pairs):
            return False
        per_half = Counter()
        for a, _ in pairs:
            per_half[remaining[a].x0 > width / 2] += 1
        dropped = set()
        for a, b in pairs:
            vote = votes[remaining[a].x0 > width / 2]
            need = max(5, .1 * per_half[remaining[a].x0 > width / 2])
            if vote['first'] > 2 * vote['second'] and vote['first'] >= need:
                dropped.add(b)
            elif vote['second'] > 2 * vote['first'] and vote['second'] >= need:
                dropped.add(a)
        if not dropped:
            return False
        remaining = [word for index, word in enumerate(remaining) if index not in dropped]
        return True

    for _ in range(6):
        found = _hidden_shift(remaining, width, frozenset(tried))
        if found is None:
            break
        shift, pairs = found
        tried.add(shift)
        apply(pairs)
    for shift in list(tried):
        for sibling in ((0.0, shift[1]), (shift[0], 0.0)):
            if sibling == (0.0, 0.0) or sibling in tried:
                continue
            pairs = _shift_pairs(remaining, width, sibling)
            if len(pairs) < 5:
                continue
            tried.add(sibling)
            apply(pairs)
    return remaining
