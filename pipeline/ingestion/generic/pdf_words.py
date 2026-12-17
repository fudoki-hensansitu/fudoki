from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from pathlib import Path
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape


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


FIGURE = re.compile(r'[\d,，.．△▲+＋\-－−‐―ー%％()（）円千万百億]*')
COPIED_TEXT_SHARE = .1


def drop_hidden_copies(pdf: Path, number: int, width: float, items: list[Word]) -> list[Word]:
    by_place: dict[tuple, list[int]] = {}
    for index, word in enumerate(items):
        by_place.setdefault((word.text, round(word.y0)), []).append(index)
    shifts = Counter()
    for members in by_place.values():
        for a in members:
            for b in members:
                gap = items[b].x0 - items[a].x0
                if 5 < gap < 80 and abs(items[b].y0 - items[a].y0) < .3:
                    shifts[round(gap, 1)] += 1
    if not shifts:
        return items
    shift, count = shifts.most_common(1)[0]
    if count < max(50, .35 * len(items)):
        return items
    pairs = []
    for members in by_place.values():
        for a in members:
            for b in members:
                if abs(items[b].x0 - items[a].x0 - shift) < .6 and abs(items[b].y0 - items[a].y0) < .3:
                    pairs.append((a, b))
    if sum(not FIGURE.fullmatch(items[a].text) for a, _ in pairs) < COPIED_TEXT_SHARE * len(pairs):
        return items
    import numpy as np
    from PIL import Image
    with tempfile.TemporaryDirectory() as directory:
        subprocess.run(['pdftoppm', '-f', str(number), '-l', str(number), '-r', '144', '-gray', '-png', str(pdf),
                        str(Path(directory) / 'page')], check=True)
        image = np.array(Image.open(next(Path(directory).glob('page*.png'))).convert('L'))
    scale = image.shape[1] / width

    def ink(word: Word) -> float:
        region = image[int(word.y0 * scale):int(word.y1 * scale) + 1, int(word.x0 * scale):int(word.x1 * scale) + 1]
        return float((region < 160).mean()) if region.size else 0.
    votes = {False: Counter(), True: Counter()}
    for a, b in pairs:
        difference = ink(items[a]) - ink(items[b])
        if abs(difference) > .06:
            votes[items[a].x0 > width / 2]['first' if difference > 0 else 'second'] += 1
    dropped = set()
    for a, b in pairs:
        vote = votes[items[a].x0 > width / 2]
        if vote['first'] > 2 * vote['second']:
            dropped.add(b)
        elif vote['second'] > 2 * vote['first']:
            dropped.add(a)
    return [word for index, word in enumerate(items) if index not in dropped]
