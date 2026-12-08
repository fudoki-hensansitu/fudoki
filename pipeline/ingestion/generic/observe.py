from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field, replace
from pathlib import Path
import json
import re
import unicodedata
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


@dataclass(frozen=True)
class Rule:
    x0: float
    y0: float
    x1: float
    y1: float

    @property
    def vertical(self) -> bool:
        return self.x0 == self.x1


@dataclass
class Page:
    number: int
    width: float
    height: float
    words: list[Word]
    rules: list[Rule] = field(default_factory=list)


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


def _strokes(char: str) -> set[str]:
    name = unicodedata.name(char, '')
    tokens = set(name.split())
    found = {t.lower() for t in tokens & {'UP', 'DOWN', 'LEFT', 'RIGHT'}}
    if 'VERTICAL' in tokens:
        found |= {'up', 'down'}
    if 'HORIZONTAL' in tokens:
        found |= {'left', 'right'}
    return found


OPENING = '（〔【「『［｛'


def rule_glyphs(items: list[Word], chars: list | None = None) -> tuple[list[Word], list[Rule]]:
    kept, rules = [], []
    for word in items:
        if not any('\u2500' <= c <= '\u257f' for c in word.text):
            kept.append(word)
            continue
        inside = sorted((c for c in chars or () if word.x0 - .5 <= (c['x0'] + c['x1']) / 2 <= word.x1 + .5
                         and word.y0 - 1 <= (c['top'] + c['bottom']) / 2 <= word.y1 + 1), key=lambda c: c['x0'])
        if [c['text'] for c in inside] == list(word.text):
            boxes = [(c['x0'], c['x1']) for c in inside]
        else:
            width = (word.x1 - word.x0) / len(word.text)
            boxes = [(word.x0 + i * width, word.x0 + (i + 1) * width) for i in range(len(word.text))]
        middle_y = (word.y0 + word.y1) / 2
        text, start = '', 0
        for index, char in enumerate(word.text):
            x0, x1 = boxes[index]
            middle_x = (x0 + x1) / 2
            strokes = _strokes(char) if '\u2500' <= char <= '\u257f' else None
            if strokes is None:
                if not text:
                    start = index
                text += char
                continue
            if text:
                kept.append(Word(text, boxes[start][0], word.y0, boxes[index - 1][1], word.y1))
                text = ''
            if strokes & {'up', 'down'}:
                rules.append(Rule(middle_x, word.y0 if 'up' in strokes else middle_y,
                                  middle_x, word.y1 if 'down' in strokes else middle_y))
            if strokes & {'left', 'right'}:
                rules.append(Rule(x0 if 'left' in strokes else middle_x, middle_y,
                                  x1 if 'right' in strokes else middle_x, middle_y))
        if text:
            kept.append(Word(text, boxes[start][0], word.y0, boxes[-1][1], word.y1))
    return kept, rules


def covered_by_notes(page, items: list[Word]) -> list[Word]:
    left, top = (getattr(page, 'bbox', None) or (0, 0))[:2]
    notes = []
    for note in page.annots or ():
        data = note.get('data') or {}
        subtype = data.get('Subtype')
        fill = [float(value) for value in data.get('C') or ()]
        if getattr(subtype, 'name', str(subtype).strip("/'")) != 'FreeText' or fill != [1.0, 1.0, 1.0] \
                or int(data.get('F') or 0) & 2:
            continue
        notes.append((note['x0'] - left, note['top'] - top, note['x1'] - left, note['bottom'] - top,
                      ''.join((note.get('contents') or '').split())))
    if not notes:
        return items
    centre = lambda word: ((word.x0 + word.x1) / 2, (word.y0 + word.y1) / 2)
    within = lambda point, box: box[0] <= point[0] <= box[2] and box[1] <= point[1] <= box[3]
    dropped, placed = set(), {}
    for box in notes:
        inside = [index for index, word in enumerate(items) if within(centre(word), box)]
        own = next((inside[start:end] for end in range(len(inside), 0, -1) for start in range(end - 1, -1, -1)
                    if box[4] and ''.join(items[index].text for index in inside[start:end]) == box[4]), [])
        if box[4] and inside and not own:
            printed = [index for index in inside if _page_chars_in(page, items[index], left, top)]
            pasted = [index for index in inside if index not in printed]
            if printed and pasted and ''.join(items[index].text for index in pasted) == box[4]:
                placed.update(_note_over_print([items[index] for index in printed],
                                               [items[index] for index in pasted], pasted))
                dropped.update(printed)
                continue
        if box[4] and inside and not own:
            raise ValueError(f'a note `{box[4]}` covers printed words but its text is not read in their place')
        covered = [items[index] for index in inside if index not in own]
        dropped.update(index for index in inside if index not in own)
        if own and not covered:
            point = centre(items[own[0]])
            partial = [index for index, w in enumerate(items) if index not in own and within(point, (w.x0, w.y0, w.x1, w.y1))]
            if not partial:
                dropped.update(own)
                continue
            split = _code_under_note(page, items[partial[0]], box, left, top) if len(partial) == 1 else None
            if split is None:
                raise ValueError(f'a note `{box[4]}` covers only part of a printed word and cannot be read in its place')
            hidden, rest = split
            placed[partial[0]] = rest
            covered = [hidden]
        if own:
            shift = max(w.x1 for w in covered) - max(items[index].x1 for index in own)
            y0, y1 = min(w.y0 for w in covered), max(w.y1 for w in covered)
            for index in own:
                word = items[index]
                placed[index] = Word(word.text, word.x0 + shift, y0, word.x1 + shift, y1)
    return [placed.get(index, word) for index, word in enumerate(items) if index not in dropped]


FIGURE = re.compile(r'[\d,，.．△▲+＋\-－−‐―ー%％()（）円千万百億]*')
COPIED_TEXT_SHARE = .1


def _note_over_print(printed: list[Word], pasted: list[Word], indices: list[int]) -> dict:
    after_first = lambda words: [word for word in words if word.y0 > min(w.y0 for w in words) + .5]
    a, b = after_first(printed), after_first(pasted)
    dx = min(w.x0 for w in a) - min(w.x0 for w in b) if a and b else min(w.x0 for w in printed) - min(w.x0 for w in pasted)
    dy = min(word.y0 for word in printed) - min(word.y0 for word in pasted)
    return {index: Word(word.text, word.x0 + dx, word.y0 + dy, word.x1 + dx, word.y1 + dy)
            for index, word in zip(indices, pasted)}


def _code_under_note(page, word: Word, box: tuple, left: float, top: float) -> tuple[Word, Word] | None:
    inside = sorted((char for char in getattr(page, 'chars', ())
                     if word.x0 - .5 <= (char['x0'] + char['x1']) / 2 - left <= word.x1 + .5
                     and word.y0 - .5 <= (char['top'] + char['bottom']) / 2 - top <= word.y1 + .5
                     and not char['text'].isspace()), key=lambda char: char['x0'])
    if ''.join(char['text'] for char in inside) != word.text:
        return None
    under = [box[0] <= (char['x0'] + char['x1']) / 2 - left <= box[2] for char in inside]
    count = under.index(False) if False in under else len(under)
    if not count or count == len(inside) or any(under[count:]) or not word.text[:count].isdigit():
        return None
    hidden = Word(word.text[:count], inside[0]['x0'] - left, word.y0, inside[count - 1]['x1'] - left, word.y1)
    rest = Word(word.text[count:], inside[count]['x0'] - left, word.y0, word.x1, word.y1)
    return hidden, rest


def _page_chars_in(page, word: Word, left: float, top: float) -> bool:
    inside = [char for char in getattr(page, 'chars', ())
              if word.x0 - .5 <= (char['x0'] + char['x1']) / 2 - left <= word.x1 + .5
              and word.y0 - .5 <= (char['top'] + char['bottom']) / 2 - top <= word.y1 + .5
              and not char['text'].isspace()]
    return ''.join(char['text'] for char in sorted(inside, key=lambda char: char['x0'])) == word.text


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


def _dark(color) -> bool:
    if color is None:
        return False
    values = color if isinstance(color, (list, tuple)) else (color,)
    values = [float(v) for v in values if isinstance(v, (int, float))]
    if not values:
        return False
    if len(values) == 4:
        return values[3] > .5 or min(values[:3]) > .5
    return max(values) < .5


SHOWN_SHARE = 4


def _segments(page, pdf: Path | None = None) -> list[Rule]:
    rules = []
    unread = []
    pieces = []
    for line in page.lines:
        if line.get('stroke', True) and _dark(line.get('stroking_color', 0)):
            x0, x1, y0, y1 = line['x0'], line['x1'], line['top'], line['bottom']
            if abs(x1 - x0) < 1:
                rules.append(Rule((x0 + x1) / 2, y0, (x0 + x1) / 2, y1))
            elif abs(y1 - y0) < 1:
                rules.append(Rule(x0, (y0 + y1) / 2, x1, (y0 + y1) / 2))
        elif line.get('stroke', True) and min(line['x1'] - line['x0'], line['bottom'] - line['top']) < 1:
            pieces.append(line)
    unread += [line for line in _joined(pieces) if max(line['x1'] - line['x0'], line['bottom'] - line['top']) > 20]
    for rect in page.rects:
        x0, x1, y0, y1 = rect['x0'], rect['x1'], rect['top'], rect['bottom']
        w, h = x1 - x0, y1 - y0
        if rect.get('fill') and not _dark(rect.get('non_stroking_color')) and min(w, h) < 2 and max(w, h) > 20:
            unread.append(rect)
        if rect.get('fill') and _dark(rect.get('non_stroking_color')) and min(w, h) < 2:
            if w < h:
                rules.append(Rule((x0 + x1) / 2, y0, (x0 + x1) / 2, y1))
            else:
                rules.append(Rule(x0, (y0 + y1) / 2, x1, (y0 + y1) / 2))
        elif rect.get('stroke') and _dark(rect.get('stroking_color')) and not (w > .98 * page.width and h > .98 * page.height):
            rules += [Rule(x0, y0, x1, y0), Rule(x0, y1, x1, y1), Rule(x0, y0, x0, y1), Rule(x1, y0, x1, y1)]
    left, top, right, bottom = page.cropbox
    left, right, top, bottom = left - 1, right + 1, top - 1, bottom + 1
    onpage = lambda x0, x1, y0, y1: x0 >= left and y0 >= top and x1 <= right and y1 <= bottom
    shown = [r for r in rules if onpage(r.x0, r.x1, r.y0, r.y1)]
    across = lambda r: r['bottom'] - r['top'] > .98 * page.height or r['x1'] - r['x0'] > .98 * page.width
    unread = [r for r in unread if onpage(r['x0'], r['x1'], r['top'], r['bottom']) and not across(r)]
    if pdf is not None and len(unread) >= 6 and len(shown) * SHOWN_SHARE <= len(unread):
        inked = _inked(pdf, page, unread)
        if sum(inked) * 5 >= len(inked) * 4:
            unread = [r for r, ink in zip(unread, inked) if ink]
        else:
            unread = []
    if pdf is not None and len(unread) >= 6 and len(shown) * SHOWN_SHARE <= len(unread):
        boxes = [{'x0': r.x0, 'x1': r.x1, 'top': r.y0, 'bottom': r.y1} for r in shown]
        blank = {id(r) for r, inked in zip(shown, _inked(pdf, page, boxes)) if not inked}
        rules = [r for r in rules if id(r) not in blank] if shown else []
        for rect in unread:
            x0, x1, y0, y1 = rect['x0'], rect['x1'], rect['top'], rect['bottom']
            rules.append(Rule((x0 + x1) / 2, y0, (x0 + x1) / 2, y1) if x1 - x0 < y1 - y0
                         else Rule(x0, (y0 + y1) / 2, x1, (y0 + y1) / 2))
    return rules


def _joined(strokes: list[dict], gap: float = 1.0) -> list[dict]:
    joined = []
    for vertical in (True, False):
        along = [s for s in strokes if (s['x1'] - s['x0'] < s['bottom'] - s['top']) == vertical]
        across = (lambda s: round((s['x0'] + s['x1']) / 2, 1)) if vertical else (lambda s: round((s['top'] + s['bottom']) / 2, 1))
        start, end = ('top', 'bottom') if vertical else ('x0', 'x1')
        for stroke in sorted(along, key=lambda s: (across(s), s[start])):
            last = joined[-1] if joined and joined[-1]['_vertical'] == vertical else None
            if last is not None and abs(across(last) - across(stroke)) <= .5 and stroke[start] - last[end] <= gap:
                last[end] = max(last[end], stroke[end])
            else:
                joined.append({**stroke, '_vertical': vertical})
    return joined


def _inked(pdf: Path, page, rects: list[dict]) -> list[bool]:
    import numpy as np
    from PIL import Image
    with tempfile.TemporaryDirectory() as directory:
        subprocess.run(['pdftoppm', '-f', str(page.page_number), '-l', str(page.page_number), '-r', '144', '-gray', '-png',
                        str(pdf), str(Path(directory) / 'page')], check=True)
        image = np.array(Image.open(next(Path(directory).glob('page*.png'))).convert('L'))
    scale = image.shape[1] / float(page.width)
    dark = []
    for rect in rects:
        y0, y1 = int(rect['top'] * scale), int(rect['bottom'] * scale) + 1
        x0, x1 = int(rect['x0'] * scale), int(rect['x1'] * scale) + 1
        region = image[max(y0 - 1, 0):y1 + 1, max(x0 - 1, 0):x1 + 1]
        dark.append(bool(region.size) and float(region.min(axis=0 if x1 - x0 > y1 - y0 else 1).mean()) < 128)
    return dark


def _to_poppler(page, rules: list[Rule]) -> list[Rule]:
    dx, dy = page.bbox[0], page.bbox[1]
    if not dx and not dy:
        return rules
    return [Rule(r.x0 - dx, r.y0 - dy, r.x1 - dx, r.y1 - dy) for r in rules]


def merge_rules(rules: list[Rule], tolerance: float = 2.5, gap: float = 2.0) -> list[Rule]:
    merged = []
    for vertical in (True, False):
        items = sorted((r for r in rules if r.vertical == vertical),
                       key=lambda r: (r.x0, r.y0) if vertical else (r.y0, r.x0))
        groups: list[list[Rule]] = []
        for rule in items:
            position = rule.x0 if vertical else rule.y0
            if groups and position - (groups[-1][0].x0 if vertical else groups[-1][0].y0) <= tolerance:
                groups[-1].append(rule)
            else:
                groups.append([rule])
        for group in groups:
            position = sum(r.x0 if vertical else r.y0 for r in group) / len(group)
            spans = sorted((r.y0, r.y1) if vertical else (r.x0, r.x1) for r in group)
            joined = [list(spans[0])]
            for start, end in spans[1:]:
                if start <= joined[-1][1] + gap:
                    joined[-1][1] = max(joined[-1][1], end)
                else:
                    joined.append([start, end])
            for start, end in joined:
                if end - start >= 3:
                    merged.append(Rule(position, start, position, end) if vertical
                                  else Rule(start, position, end, position))
    return merged


def observe(pdf: Path, pages: list[int], cache: Path | None = None,
            character_map: dict[str, str] | None = None) -> list[Page]:
    if not pages:
        return []
    if cache is not None and cache.exists():
        data = json.loads(cache.read_text())
        if data['pages'] == pages and data.get('character_map', {}) == (character_map or {}):
            return [Page(p['number'], p['width'], p['height'], [Word(*w) for w in p['words']],
                         [Rule(*r) for r in p['rules']]) for p in data['observed']]
    import pdfplumber
    result = []
    first, last = min(pages), max(pages)
    poppler = words(pdf, first, last, character_map)
    with pdfplumber.open(pdf) as document:
        for number in pages:
            width, height, items = poppler[number]
            page = document.pages[number - 1]
            items = drop_hidden_copies(pdf, number, width, items)
            items = covered_by_notes(page, items)
            items, glyph_rules = rule_glyphs(items, page.chars)
            result.append(Page(number, width, height, items, merge_rules(_to_poppler(page, _segments(page, pdf)) + glyph_rules)))
            page.close()
    if cache is not None:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps({'pages': pages, 'character_map': character_map or {}, 'observed': [
            {'number': p.number, 'width': p.width, 'height': p.height,
             'words': [[w.text, w.x0, w.y0, w.x1, w.y1] for w in p.words],
             'rules': [[r.x0, r.y0, r.x1, r.y1] for r in p.rules]} for p in result]}, ensure_ascii=False))
    return result


def polyline_rules(pdf: Path, pages: list[Page]) -> list[Page]:
    import pdfplumber
    result = []
    with pdfplumber.open(pdf) as document:
        for observed in pages:
            page = document.pages[observed.number - 1]
            added = []
            for curve in page.curves:
                path = curve.get('path') or []
                if not curve.get('stroke') or not _dark(curve.get('stroking_color', 0)) or any(op not in ('m', 'l') for op, *_ in path):
                    continue
                points = curve['pts']
                for (x0, y0), (x1, y1) in zip(points, points[1:]):
                    if abs(x1 - x0) < 1 and abs(y1 - y0) >= 1:
                        added.append(Rule((x0 + x1) / 2, min(y0, y1), (x0 + x1) / 2, max(y0, y1)))
                    elif abs(y1 - y0) < 1 and abs(x1 - x0) >= 1:
                        added.append(Rule(min(x0, x1), (y0 + y1) / 2, max(x0, x1), (y0 + y1) / 2))
            added = _to_poppler(page, added)
            page.close()
            result.append(Page(observed.number, observed.width, observed.height, observed.words,
                               merge_rules(list(observed.rules) + added)) if added else observed)
    return result


def cropped(pdf: Path, pages: list[Page], sheet_of=None) -> list[Page]:
    import pdfplumber
    result = []
    with pdfplumber.open(pdf) as document:
        boxes = {page.number: document.pages[page.number - 1].cropbox for page in pages}
        sheets = {page.number: page for page in pages}
        for page in pages:
            left, top, right, bottom = boxes[page.number]
            if sheet_of is not None and (source := sheets[sheet_of(page.number, boxes)]) is not page:
                page = Page(page.number, page.width, page.height, source.words, source.rules)
            inside = lambda x, y: left <= x <= right and top <= y <= bottom
            words = [w for w in page.words if inside((w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2)]
            rules = []
            for rule in page.rules:
                x0, x1 = max(rule.x0, left - 1), min(rule.x1, right + 1)
                y0, y1 = max(rule.y0, top - 1), min(rule.y1, bottom + 1)
                if x0 <= x1 and y0 <= y1 and (x1 - x0 > 1 or y1 - y0 > 1):
                    rules.append(Rule(x0, y0, x1, y1))
            result.append(Page(page.number, page.width, page.height, words, rules))
    return result
