import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field, replace

from ingestion.generic import layout
from ingestion.generic.layout import Band, Glyph, Logical, is_amount
from ingestion.generic.observe import Page, Rule, Word
from ingestion.generic.patterns import document_quirk
from ingestion.generic.patterns.layout import running_titles as rt

FRAME_REACH = 3.0
LINE = 2.5
PITCH = 14.0
GAP = 18.0
MARK = re.compile(r'^[(（](款|項|目)[)）]$')
UNIT_WORDS = {'千円', '(単位:千円)'}


def norm(value: str) -> str:
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', value))


def lines(words: list[Word]) -> list[list[Word]]:
    found: list[tuple[float, list[Word]]] = []
    for word in sorted(words, key=lambda w: ((w.y0 + w.y1) / 2, w.x0)):
        centre = (word.y0 + word.y1) / 2
        if found and abs(found[-1][0] - centre) < LINE:
            found[-1][1].append(word)
        else:
            found.append((centre, [word]))
    return [sorted(ws, key=lambda w: w.x0) for _, ws in found]


def kind(line: list[Word]) -> str | None:
    value = norm(''.join(w.text for w in line))
    if '本年度予算額' in value and '前年度予算額' in value and value.startswith(('目', '科目')):
        return 'header'
    if value == '財源内訳':
        return 'funds'
    if value == '節区分':
        return 'setsu'
    if value.endswith('計上説明'):
        return 'notes'
    return None


@dataclass
class Placed:
    words: list[Word] = field(default_factory=list)
    shifts: list[tuple[tuple, float, tuple]] = field(default_factory=list)
    rules: list[Rule] = field(default_factory=list)

    def put(self, word: Word, dx: float, y0: float | None = None, height: float | None = None) -> None:
        top = word.y0 if y0 is None else y0
        bottom = word.y1 if y0 is None else top + (height if height is not None else word.y1 - word.y0)
        moved = Word(word.text, word.x0 + dx, top, word.x1 + dx, bottom)
        self.words.append(moved)
        self.shifts.append(((moved.x0, moved.y0, moved.x1, moved.y1), dx, (word.x0, word.y0, word.x1, word.y1)))

    def made(self, text: str, x0: float, y0: float, x1: float, y1: float) -> None:
        self.words.append(Word(text, x0, y0, x1, y1))


def frame_edges(page: Page) -> tuple[float, float] | None:
    verticals = sorted((r for r in page.rules if r.vertical), key=lambda r: r.y0 - r.y1)
    if len(verticals) < 2:
        return None
    longest = verticals[0].y1 - verticals[0].y0
    edges = sorted(r.x0 for r in verticals if r.y1 - r.y0 > longest * 0.8)
    return (edges[0], edges[-1]) if len(edges) >= 2 else None


def full_rows(page: Page, left: float, right: float) -> list[float]:
    return sorted(r.y0 for r in page.rules
                  if not r.vertical and r.x0 <= left + FRAME_REACH and r.x1 >= right - FRAME_REACH)


def above(rows: list[float], y: float) -> float:
    return max((r for r in rows if r <= y + 1), default=y - 2)


def unpadded_lines(words: list[Word]) -> list[Word]:
    moved, gone = {}, set()
    for line in lines(words):
        runs = [[line[0]]]
        for before, word in zip(line, line[1:]):
            if word.x0 - before.x1 < word.y1 - word.y0:
                runs[-1].append(word)
            else:
                runs.append([word])
        for run in runs:
            while len(run) > 1 and not run[-1].text.strip('・'):
                gone.add(id(run.pop()))
            word = run[-1]
            text = word.text.rstrip('・')
            if text == word.text or not text or word.text.startswith('・'):
                continue
            width = (word.x1 - word.x0) / len(word.text)
            moved[id(word)] = Word(text, word.x0, word.y0, word.x1 - (len(word.text) - len(text)) * width, word.y1)
    return [moved.get(id(w), w) for w in words if id(w) not in gone]


def split_cards(page: Page, left: float, right: float):
    rows = full_rows(page, left, right)
    bottom = rows[-1] if rows else page.height
    marks = []
    for line in lines(page.words):
        found = kind(line)
        if found:
            top = above(rows, min(w.y0 for w in line))
            marks.append((found, top, line))
    if not any(k == 'header' or k == 'notes' for k, _, _ in marks):
        return None
    empty = {id(w) for (k, _, line), (n, _, _) in zip(marks, marks[1:]) if k == n == 'header' for w in line}
    marks = [m for m in marks if not (m[0] == 'header' and id(m[2][0]) in empty)]
    blocks = []
    for index, (found, top, line) in enumerate(marks):
        end = marks[index + 1][1] if index + 1 < len(marks) else bottom
        heading = {id(w) for w in line} if found != 'header' else set()
        words = [w for w in page.words if top <= (w.y0 + w.y1) / 2 < end and id(w) not in heading and id(w) not in empty]
        if found in ('header', 'setsu'):
            words = unpadded_lines(words)
        blocks.append((found if found != 'header' else 'subject', top, end, words, line))
    first = marks[0][1]
    outside = [w for w in page.words if (w.y0 + w.y1) / 2 < first and id(w) not in empty]
    foot = [w for w in page.words if (w.y0 + w.y1) / 2 >= bottom]
    return outside, blocks, foot, rows


def dividing(page: Page, top: float, bottom: float, left: float, right: float) -> tuple[list[float], list[float]]:
    reach = defaultdict(float)
    for r in page.rules:
        if not r.vertical and top + 1 < r.y0 < bottom - 1:
            reach['h', round(r.y0, 1)] += min(r.x1, right) - max(r.x0, left)
    horizontals = sorted(y for (kind, y), length in reach.items() if kind == 'h' and length >= (right - left) * .9)
    start = horizontals[0] if horizontals and horizontals[0] - top < 25 else top
    empty = bool(horizontals) and not any(horizontals[-1] + 1 < (w.y0 + w.y1) / 2 < bottom - 1 and left < w.x0 < right
                                          for w in page.words)
    end = horizontals[-1] if horizontals and (bottom - horizontals[-1] > 100 or empty) and horizontals[-1] > start else bottom
    for r in page.rules:
        if r.vertical and r.y0 < end - 1 and r.y1 > start + 1 and left + FRAME_REACH < r.x0 < right - FRAME_REACH:
            reach['v', round(r.x0, 1)] += min(r.y1, end) - max(r.y0, start)
    verticals = sorted(x for (kind, x), length in reach.items() if kind == 'v' and length >= (end - start) * .6)
    return verticals, horizontals


def cut_at(word: Word, edge: float) -> list[Word]:
    text = word.text
    units = [0.5 if re.fullmatch(r'[0-9,.]', ch) else 1.0 for ch in text]
    scale = (word.x1 - word.x0) / sum(units)
    bounds, x = [], word.x0
    for unit in units[:-1]:
        x += unit * scale
        bounds.append(x)
    if not bounds:
        return [word]
    index = min(range(len(bounds)), key=lambda i: abs(bounds[i] - edge))
    cut = bounds[index]
    return [Word(text[:index + 1], word.x0, word.y0, cut, word.y1), Word(text[index + 1:], cut + 1, word.y0, word.x1, word.y1)]


def setsu_lines(page: Page, words: list[Word], top: float, bottom: float, left: float, right: float,
                fallback: list[float] = ()) -> list[list[Word]]:
    verticals, horizontals = dividing(page, top, bottom, left, right)
    if not verticals and fallback:
        verticals = list(fallback)
    for edge in verticals:
        words = [part for w in words
                 for part in (cut_at(w, edge) if w.x0 + 3 < edge < w.x1 - 3 else [w])]
    edges = [left, *verticals, right]
    bands = [top, *horizontals, bottom]
    cells = []
    for upper, lower in zip(bands, bands[1:]):
        for x0, x1 in zip(edges, edges[1:]):
            inside = [w for w in words if upper <= (w.y0 + w.y1) / 2 < lower and x0 <= (w.x0 + w.x1) / 2 < x1
                      and norm(w.text) not in UNIT_WORDS]
            if inside:
                cells.append(inside)
    return cells


def cell_line(cell: list[Word]) -> tuple[list[Word], list[Word]]:
    names, amounts, number = [], [], None
    first = min(cell, key=lambda w: w.x0)
    if re.fullmatch(r'[0-9０-９]+', norm(first.text)) and any(not is_amount(w.text) for w in cell):
        number = first
    for line in lines([w for w in cell if w is not number]):
        words, tail = list(line), []
        while words and is_amount(words[-1].text):
            tail.insert(0, words.pop())
        names.extend(words)
        amounts.extend(tail)
    return ([number] if number is not None else []) + names, amounts


DEPARTMENT_OPEN, DEPARTMENT_CLOSE = '〔[【・', '〕]】・'


def after_departments(words: list[Word]) -> dict[int, float]:
    moves = {}
    for line in lines(words):
        dotted = len(line) > 1 and norm(line[-1].text)[-1:] == '・'
        opening = max((i for i, w in enumerate(line) if norm(w.text)[:1] in DEPARTMENT_OPEN
                       and (dotted or norm(w.text)[:1] != '・')), default=None)
        last = max((i for i, w in enumerate(line) if rt.priced([Glyph(w.text, 0, 0, 0, 0, 0, 0)])), default=None)
        tail = ''.join(norm(w.text) for w in line[last + 1:]) if last is not None else ''
        if last and (opening is None or opening > last) and re.search(r'(課|室|所)・?$', tail) \
                and not re.search(r'[0-9]', tail):
            moves[id(line[last])] = line[-1].x1 + 4 - line[last].x0
            continue
        if opening is None:
            priced = [i for i, w in enumerate(line) if re.fullmatch(r'[0-9][0-9,]*', norm(w.text))
                      and rt.priced([Glyph(w.text, 0, 0, 0, 0, 0, 0)])]
            if len(priced) == 1 and 0 < priced[0] < len(line) - 1 and len(norm(line[priced[0] + 1].text)) > 3 and not any(
                    rt.priced([Glyph(w.text, 0, 0, 0, 0, 0, 0)]) for w in line[priced[0] + 1:]):
                moves[id(line[priced[0]])] = line[-1].x1 + 4 - line[priced[0]].x0
            continue
        closing = next((i for i in range(opening, len(line)) if norm(line[i].text)[-1:] in DEPARTMENT_CLOSE), None)
        if closing is None or closing != len(line) - 1:
            continue
        before = line[:opening]
        amounts = []
        while before and rt.priced([Glyph(before[-1].text, 0, 0, 0, 0, 0, 0)]):
            amounts.insert(0, before.pop())
        if not amounts:
            continue
        end = line[closing].x1 + 4
        for word in amounts:
            moves[id(word)] = end - amounts[0].x0
    return moves


def apart_amounts(words: list[Word]) -> dict[int, float]:
    moves = {}
    for line in lines(words):
        for before, word in zip(line, line[1:]):
            if word.x0 - before.x1 < rt.SPLIT_GAP and not rt.priced([Glyph(before.text, 0, 0, 0, 0, 0, 0)]) \
                    and re.fullmatch(r'[0-9]{1,3}(?:,[0-9]{3})*千円', norm(word.text)):
                moves[id(word)] = rt.SPLIT_GAP + 1 - (word.x0 - before.x1)
    return moves


def office_headings(words: list[Word]) -> dict[int, float]:
    moves = {}
    printed = lines(words)
    for line, following in zip(printed, printed[1:]):
        texts = [norm(w.text) for w in line]
        priced = next((i for i, w in enumerate(line) if rt.priced([Glyph(w.text, 0, 0, 0, 0, 0, 0)])), None)
        if not priced or re.match(r'[0-9(（]', texts[0]):
            continue
        name, tail = ''.join(texts[:priced]), ''.join(texts[priced + 1:])
        if tail != f'[{name}]':
            continue
        dx = following[0].x0 - line[0].x0
        if 0 < dx <= 6:
            for word in line[:priced]:
                moves[id(word)] = dx
    return moves


def amount_value(text: str) -> int | None:
    found = re.fullmatch(r'([0-9]{1,3}(?:,[0-9]{3})*)(?:千円)?', norm(text))
    return int(found.group(1).replace(',', '')) if found else None


PURPOSE = re.compile(r'を計上(?:[0-9,]+千円)?(?:[\[〔][^\]〕]*[\]〕])?$')


def restated_lines(words: list[Word], held: set) -> list[list[Word]]:
    printed = lines(words)
    found = []
    for index, line in enumerate(printed[:2]):
        text = norm(''.join(w.text for w in line))
        if text[:1].isdigit():
            break
        if PURPOSE.search(text):
            found.extend(printed[:index + 1])
            break
    for index, line in enumerate(printed):
        text = norm(''.join(w.text for w in line))
        if line not in found and ((index == 0 and '計上' in text) or text.startswith('合計')) \
                and any(amount_value(w.text) in held for w in line):
            found.append(line)
    return found


def inner_boxes(page: Page, top: float, bottom: float, left: float, right: float) -> list[tuple]:
    rules = [r for r in page.rules if top < (r.y0 + r.y1) / 2 < bottom
             and not (not r.vertical and r.x0 <= left + FRAME_REACH and r.x1 >= right - FRAME_REACH)
             and not (r.vertical and (abs(r.x0 - left) < FRAME_REACH or abs(r.x0 - right) < FRAME_REACH))]
    boxes: list[list[float]] = []
    for rule in sorted(rules, key=lambda r: (r.y0, r.x0)):
        box = [rule.x0, rule.y0, rule.x1, rule.y1]
        for other in boxes:
            if box[0] <= other[2] + 2 and other[0] <= box[2] + 2 and box[1] <= other[3] + 2 and other[1] <= box[3] + 2:
                other[0], other[1] = min(other[0], box[0]), min(other[1], box[1])
                other[2], other[3] = max(other[2], box[2]), max(other[3], box[3])
                break
        else:
            boxes.append(box)
    return [tuple(b) for b in boxes if b[2] - b[0] > 20 and b[3] - b[1] > 8]



@dataclass
class Columns:
    left: float
    right: float
    inner: list[float]
    headings: list[str]
    levels: tuple
    held: set = field(default_factory=set)


LEVEL_HEADINGS = ('款', '項', '目')


def amount_headings(line: list[Word], inner: list[float], right: float) -> list[str]:
    edges = [*inner, right]
    return [norm(''.join(w.text for w in line if a <= (w.x0 + w.x1) / 2 < b)) for a, b in zip(edges, edges[1:])]


def split_code(line: list[Word], names_right: float) -> list[Word]:
    first = min(line, key=lambda w: w.x0)
    found = re.fullmatch(r'([0-9]{1,2})([^0-9,，.．、].*)', norm(first.text))
    if found is None or first.x1 > names_right:
        return line
    units = [0.5 if ch.isdigit() else 1.0 for ch in first.text]
    cut = first.x0 + (first.x1 - first.x0) * sum(units[:len(found.group(1))]) / sum(units)
    return [Word(found.group(1), first.x0, first.y0, cut, first.y1), Word(found.group(2), cut + 3, first.y0, first.x1, first.y1),
            *(w for w in line if w is not first)]


def line_glyphs(line: list[Word]) -> list[Glyph]:
    return [Glyph(w.text, w.x0, w.y0, w.x1, w.y1, 0, 0.0) for w in line]


def place_page(page: Page, columns: Columns | None):
    edges = frame_edges(page)
    if edges is None:
        return None
    left, right = edges
    split = split_cards(page, left, right)
    if split is None:
        return None
    outside, blocks, _foot, rows = split
    width = right - left
    placed = Placed()
    left_out = []
    marked_page = any(MARK.match(norm(w.text)) for b in blocks if b[0] == 'subject' for w in b[3])
    titled = {id(w) for line in lines(outside) if rt.title(line_glyphs(line)) is not None for w in line}
    for word in outside:
        if marked_page and id(word) in titled:
            continue
        if norm(word.text) in UNIT_WORDS:
            top = min(w.y0 for w in outside) - (word.y1 - word.y0) - 4
            placed.put(word, 0, top)
        else:
            placed.put(word, 0)
    scopes = []
    cards = []
    for block in blocks:
        if block[0] == 'subject' or not cards:
            cards.append([])
        cards[-1].append(block)
    level_width = None
    for index, card in enumerate(cards):
        subject = next((b for b in card if b[0] == 'subject'), None)
        if subject is not None:
            _, s_top, s_bottom, s_words, header_line = subject
            inner = dividing(page, s_top, s_bottom, left, right)[0]
            if not inner:
                return None
            marked = any(MARK.match(norm(w.text)) for b in blocks if b[0] == 'subject' for w in b[3])
            columns = Columns(left, right, inner, amount_headings(header_line, inner, right),
                              LEVEL_HEADINGS if marked else ('目',))
            columns.held = {amount_value(w.text) for w in s_words} - {None}
        elif columns is None:
            return None
        elif abs(columns.left - left) > 10 and abs((columns.right - columns.left) - (right - left)) <= 1:
            dx = left - columns.left
            columns = replace(columns, left=left, right=right, inner=[x + dx for x in columns.inner])
        level_width = columns.inner[0] - left
        shift = (len(columns.levels) - 1) * level_width
        setsu_left = right + shift
        notes_left = setsu_left + width
        far = notes_left + width + 80
        card_top = subject[1] if subject is not None else card[0][1]
        header_bottom = card_top + 28
        next_top = cards[index + 1][0][1] if index + 1 < len(cards) else max(rows) if rows else page.height
        mid = card_top + 7
        made = [(heading, left + i * level_width, left + (i + 1) * level_width)
                for i, heading in enumerate(columns.levels)]
        amount_edges = [x + shift for x in [*columns.inner, right]]
        made += [(h, a, b) for h, a, b in zip(columns.headings, amount_edges, amount_edges[1:])]
        made += [('節', setsu_left, notes_left), ('説明', notes_left, far)]
        for heading, a, b in made:
            placed.made(heading, (a + b) / 2 - 5 * len(heading), mid - 5, (a + b) / 2 + 5 * len(heading), mid + 5)
        bottoms = [header_bottom + 2]
        first_row = None
        if subject is not None:
            body = [w for w in s_words if (w.y0 + w.y1) / 2 > max(w.y1 for w in header_line) + 1]
            units = [w for w in body if norm(w.text) in UNIT_WORDS]
            for word in units:
                placed.put(word, shift, header_bottom - 2 - min(word.y1 - word.y0, 10), min(word.y1 - word.y0, 10))
            level, rows_of = '目', []
            for line in lines([w for w in body if w not in units]):
                marks = [w for w in line if MARK.match(norm(w.text))]
                rest = [w for w in line if w not in marks]
                if marks:
                    level = MARK.match(norm(marks[0].text)).group(1)
                if rest:
                    rows_of.append([split_code(rest, columns.inner[0]), level])
            priced = [i for i, (rest, _) in enumerate(rows_of)
                      if any((w.x0 + w.x1) / 2 >= columns.inner[0] for w in rest)]
            if len(columns.levels) > 1 and priced and rows_of[priced[-1]][1] != '目':
                last = rows_of[priced[-1]][0][0].y0
                before = rows_of[priced[-2]][0][0].y0 if len(priced) > 1 else None
                for row in rows_of:
                    y = row[0][0].y0
                    if (y >= last) if before is None else (y > before and abs(y - last) < abs(y - before)):
                        row[1] = '目'
            heads = {}
            for (rest, _), following in zip(rows_of, rows_of[1:]):
                bare = not any((w.x0 + w.x1) / 2 >= columns.inner[0] for w in rest) and not re.match(
                    r'[0-9]', norm(min(rest, key=lambda w: w.x0).text))
                coded = re.fullmatch(r'[0-9]{1,2}', norm(min(following[0], key=lambda w: w.x0).text))
                gap = following[0][0].y0 - max(w.y0 for w in rest)
                if bare and coded and 8 < gap < 16:
                    heads.update({id(w): following[0][0].y0 - 6 for w in rest})
            ruled = sorted(r.y0 for r in page.rules if not r.vertical and r.x0 <= left + FRAME_REACH
                           and r.x1 >= columns.inner[0] - FRAME_REACH and s_top < r.y0 < s_bottom)
            printed_rows = defaultdict(list)
            for row in rows_of:
                printed_rows[sum(y < min(w.y0 for w in row[0]) for y in ruled)].append(row)
            marked_rows = {sum(y < w.y0 for y in ruled) for w in body if MARK.match(norm(w.text))}
            for key, printed in printed_rows.items():
                names = [[w for w in row[0] if (w.x0 + w.x1) / 2 < columns.inner[0]] for row in printed]
                if key not in marked_rows or any(w.x1 > columns.inner[0] + 2 for line in names for w in line):
                    continue
                names = [line for line in names if line]
                amounts = [w for row in printed for w in row[0] if (w.x0 + w.x1) / 2 >= columns.inner[0]]
                if (len(names) < 2 or len(lines(amounts)) != 1
                        or any(re.match(r'[0-9]', norm(min(line, key=lambda w: w.x0).text)) for line in names)):
                    continue
                first = min(names[0], key=lambda w: w.x0)
                whole = Word(''.join(w.text for line in names for w in sorted(line, key=lambda w: w.x0)), first.x0,
                             first.y0, max(w.x1 for line in names for w in line), first.y1)
                gone = {id(w) for line in names for w in line}
                for row in printed:
                    row[0] = [w for w in row[0] if id(w) not in gone]
                printed[0][0].insert(0, whole)
                heads[id(whole)] = min(w.y0 for w in amounts)
            rows_of = [row for row in rows_of if row[0]]
            for rest, level in rows_of:
                row_level = LEVEL_HEADINGS[0] if '合計' in norm(''.join(w.text for w in rest)) else level
                offset = {'款': 0, '項': level_width, '目': shift}[row_level if row_level in columns.levels else '目']
                for word in rest:
                    in_names = (word.x0 + word.x1) / 2 < columns.inner[0]
                    placed.put(word, offset if in_names else shift, heads.get(id(word)))
                if first_row is None and (row_level == '目' or row_level not in columns.levels) and any(
                        (w.x0 + w.x1) / 2 >= columns.inner[0] for w in rest):
                    first_row = min(heads.get(id(w), w.y0) for w in rest)
                bottoms.append(max(w.y1 for w in rest))
        row_top = first_row if first_row is not None else header_bottom + 4
        row_top = max(row_top, header_bottom + 1)
        for name, b_top, b_bottom, words, _ in card:
            if name == 'funds':
                left_out.append(((left, b_top, right, b_bottom), words))
            elif name == 'setsu':
                cells = [cell_line(split_code(cell, right)) for cell in
                         setsu_lines(page, words, b_top, b_bottom, left, right, columns.inner)]
                room = max(next_top - 8 - row_top, 1.0)
                pitch = max(6.0, min(PITCH, room / (len(cells) + 1)))
                height = pitch - 2
                y = row_top
                for names, amounts in cells:
                    x = setsu_left + 28
                    for position, word in enumerate(names):
                        if position == 0 and re.fullmatch(r'[0-9０-９]+', norm(word.text)):
                            placed.put(word, setsu_left + 16 - word.x1, y, height)
                            continue
                        placed.put(word, x - word.x0, y, height)
                        x += word.x1 - word.x0 + 1
                    for word in amounts:
                        placed.put(word, setsu_left + width - 4 - word.x1, y, height)
                    y += pitch
                bottoms.append(y)
            elif name == 'notes' and words:
                boxes = inner_boxes(page, b_top, b_bottom, left, right)
                inside = lambda w, box: box[0] <= (w.x0 + w.x1) / 2 <= box[2] and box[1] <= (w.y0 + w.y1) / 2 <= box[3]
                for box in boxes:
                    held = [w for w in words if inside(w, box)]
                    if held:
                        left_out.append((box, held))
                words = [w for w in words if not any(inside(w, box) for box in boxes)]
                if (below := document_quirk('departments_below')) is not None:
                    words = below.module.join(lines(words), lambda w: rt.priced([Glyph(w.text, 0, 0, 0, 0, 0, 0)]))
                for line in lines(words):
                    text = norm(''.join(w.text for w in line))
                    if text.startswith('〔') and text.endswith('〕'):
                        box = (min(w.x0 for w in line), min(w.y0 for w in line), max(w.x1 for w in line),
                               max(w.y1 for w in line))
                        left_out.append((box, line))
                        words = [w for w in words if w not in line]
                for restated in (restated_lines(words, columns.held) if len(columns.levels) > 1 else []):
                    box = (min(w.x0 for w in restated), min(w.y0 for w in restated), max(w.x1 for w in restated),
                           max(w.y1 for w in restated))
                    left_out.append((box, restated))
                    words = [w for w in words if w not in restated]
                moves = after_departments(words)
                for key, dx in apart_amounts(words).items():
                    moves.setdefault(key, dx)
                for key, dx in office_headings(words).items():
                    moves[key] = moves.get(key, 0.0) + dx
                for word in words:
                    placed.put(word, notes_left - left + moves.get(id(word), 0.0))
                if words:
                    bottoms.append(max(w.y1 for w in words))
        bottom = max(bottoms) + 3
        scopes.append((left, card_top, right, card[-1][2]))
        for x in (*(left + i * level_width for i in range(len(columns.levels))), *amount_edges, notes_left, far):
            placed.rules.append(Rule(x, card_top, x, bottom))
        for y in (card_top, card_top + 15, header_bottom, bottom):
            placed.rules.append(Rule(left, y, far, y))
    base = page.width + 50
    words = [Word(w.text, w.x0 + base, w.y0, w.x1 + base, w.y1) for w in placed.words]
    shifts = [((b[0] + base, b[1], b[2] + base, b[3]), dx + base, printed) for b, dx, printed in placed.shifts]
    rules = [Rule(r.x0 + base, r.y0, r.x1 + base, r.y1) for r in placed.rules]
    synthetic = Page(page.number, far + base + 20, max(page.height, max(r.y1 for r in rules) + 20), words, rules)
    placed.shifts = shifts
    return synthetic, left_out, placed.shifts, columns, scopes


def carry(glyph: Glyph, shifts) -> Glyph:
    cx, cy = (glyph.x0 + glyph.x1) / 2, (glyph.y0 + glyph.y1) / 2
    for (x0, y0, x1, y1), dx, printed in shifts:
        if x0 - 0.01 <= cx <= x1 + 0.01 and y0 - 0.01 <= cy <= y1 + 0.01:
            if (y0, y1) == (printed[1], printed[3]):
                return Glyph(glyph.text, glyph.x0, glyph.y0, glyph.x1, glyph.y1, glyph.page, glyph.offset + dx)
            return rt.Carried(glyph.text, glyph.x0, glyph.y0, glyph.x1, glyph.y1, glyph.page, glyph.offset,
                              (glyph.x0 - dx, printed[1], glyph.x1 - dx, printed[3]))
    return glyph

def funds_logical(page: int, left: float, right: float, top: float, bottom: float, words: list[Word]) -> Logical:
    glyphs = [Glyph(w.text, w.x0, w.y0, w.x1, w.y1, page, 0.0) for w in words]
    band = Band(left, right, page, ('財源内訳',), [], top, bottom, glyphs, kind='label', top=top)
    return Logical([page], [band], None, [])


def split_glue(head: str, tail: str) -> str | None:
    if re.fullmatch(r'[△▲]?[0-9,]*[0-9],', head) and re.match(r'[0-9]{3}(?:[,千円]|$)', tail):
        return ''
    if re.fullmatch(r'[△▲]?[0-9]{1,3}(?:,[0-9]{3})*', head):
        if re.fullmatch(r',[0-9]{3}(?:,[0-9]{3})*(?:千円|円|件|人)?', tail):
            return ''
        if re.fullmatch(r'[0-9]{3}(?:,[0-9]{3})*千円', tail):
            return ','
    return None


def join_comma_splits(words: list[Word]) -> list[Word]:
    result, taken = [], set()
    ordered = sorted(words, key=lambda w: (round(w.y0), w.x0))
    for index, word in enumerate(ordered):
        if id(word) in taken:
            continue
        joined = word
        for following in ordered[index + 1:]:
            if abs(following.y0 - joined.y0) > LINE:
                break
            glue = split_glue(joined.text, following.text)
            if (glue is None and following.x0 - joined.x1 < 1 and re.fullmatch(r'[△▲]?[0-9,]+', joined.text)
                    and re.fullmatch(r'[0-9,]+', following.text)):
                glue = ''
            if glue is not None and 0 <= following.x0 - joined.x1 < 6:
                joined = Word(joined.text + glue + following.text, joined.x0, min(joined.y0, following.y0),
                              following.x1, max(joined.y1, following.y1))
                taken.add(id(following))
            else:
                break
        result.append(joined)
    return result


def join_open_parens(words: list[Word]) -> list[Word]:
    result, taken = [], set()
    ordered = sorted(words, key=lambda w: (round(w.y0), w.x0))
    for word, following in zip(ordered, [*ordered[1:], None]):
        if id(word) in taken:
            continue
        if (following is not None and abs(following.y0 - word.y0) <= LINE and 0 <= following.x0 - word.x1 < 6
                and (norm(word.text) == '(' and re.fullmatch(r'[^()（）]{1,3}\)', norm(following.text))
                     or re.fullmatch(r'\((?:款|項|目)', norm(word.text)) and norm(following.text) == ')')):
            result.append(Word(word.text + following.text, word.x0, min(word.y0, following.y0), following.x1,
                               max(word.y1, following.y1)))
            taken.add(id(following))
        else:
            result.append(word)
    return result


def contained_fragments(words: list[Word]) -> list[Word]:
    size = {id(w): len(norm(w.text)) for w in words}

    def inside(small: Word, large: Word) -> bool:
        return (small.x0 >= large.x0 - 1.5 and small.x1 <= large.x1 + 1.5 and small.y0 >= large.y0 - 1.5
                and small.y1 <= large.y1 + 1.5 and size[id(small)] < size[id(large)])
    return [w for w in words if not any(o is not w and inside(w, o) for o in words)]


def strip_bars(words: list[Word]) -> list[Word]:
    result = []
    for w in words:
        text = w.text.lstrip('|｜').rstrip('|｜')
        if not text:
            continue
        if text != w.text:
            width = (w.x1 - w.x0) / max(len(w.text), 1)
            lead = len(w.text) - len(w.text.lstrip('|｜'))
            trail = len(w.text) - len(w.text.rstrip('|｜'))
            w = Word(text, w.x0 + lead * width, w.y0, w.x1 - trail * width, w.y1)
        result.append(w)
    return result


def split_marks(words: list[Word]) -> list[Word]:
    result = []
    for w in words:
        found = re.match(r'([(（](?:款|項|目)[)）])(.+)', w.text)
        if found is None:
            result.append(w)
            continue
        cut = w.x0 + (w.x1 - w.x0) * 3 / len(w.text)
        result += [Word(found.group(1), w.x0, w.y0, cut, w.y1), Word(found.group(2), cut + 2, w.y0, w.x1, w.y1)]
    return result


def summary_page(page: Page) -> bool:
    for line in lines(page.words):
        value = norm(''.join(w.text for w in line))
        if value.startswith('項') and '本年度' in value and '前年度' in value:
            return True
        if value.startswith('比較'):
            return True
    return False




def read(pages, **options):
    shifts_by_page, scopes_by_page, left_out, synthetic, columns = {}, {}, [], [], None
    for page in pages:
        page.words = join_open_parens(join_comma_splits(rt.join_full_width(split_marks(strip_bars(contained_fragments(page.words))))))
        wide = rt.extend_columns(page)
        page.words = rt.inside_rules(page.words, wide.rules)
        if summary_page(page):
            left_out.append(funds_logical(page.number, 0.0, page.width, 0.0, page.height, page.words))
            continue
        made = place_page(page, columns)
        if made is None:
            base = page.width + 50
            synthetic.append(Page(page.number, wide.width + base, wide.height,
                                  [Word(w.text, w.x0 + base, w.y0, w.x1 + base, w.y1) for w in page.words],
                                  [Rule(r.x0 + base, r.y0, r.x1 + base, r.y1) for r in wide.rules]))
            shifts_by_page[page.number] = [((w.x0 + base, w.y0, w.x1 + base, w.y1), base, (w.x0, w.y0, w.x1, w.y1))
                                           for w in page.words]
            if wide.rules:
                scopes_by_page[page.number] = [(min(r.x0 for r in wide.rules), min(r.y0 for r in wide.rules),
                                                max(r.x1 for r in wide.rules), max(r.y1 for r in wide.rules))]
            continue
        built, frames, shifts, columns, scopes = made
        scopes_by_page[page.number] = scopes
        synthetic.append(built)
        shifts_by_page[page.number] = shifts
        left_out.extend(funds_logical(page.number, box[0], box[2], box[1], box[3], words) for box, words in frames)
    logicals = layout.logical_pages(synthetic, **options)
    for logical in logicals:
        for band in logical.bands:
            band.words = [carry(g, shifts_by_page.get(g.page, ())) for g in band.words]
        logical.outside = [carry(g, shifts_by_page.get(g.page, ())) for g in logical.outside]
    seen = set()
    for logical in logicals:
        for number in sorted({band.page for band in logical.bands} - seen):
            seen.add(number)
            logical.bands.extend(Band(x0, x1, number, ('枠',), [], top, bottom, [], kind=None, top=top)
                                 for x0, top, x1, bottom in scopes_by_page.get(number, ()))
    heading = (options.get('header') or {}).get('title_amount')
    full = {page.number: rt.full_rules(page) for page in synthetic}
    verticals = {page.number: [rule for rule in page.rules if rule.vertical and rule.y1 - rule.y0 >= rt.stacked_titles.MIN_RULE]
                 for page in synthetic}
    for logical in logicals:
        moved = rt.between_tables(logical, verticals, full)
        gone = {id(w) for _, w in moved}
        for band in logical.bands:
            band.words = rt.rejoin_total_tails(rt.join_split_yen(rt.split_glued_yen(rt.drop_units(
                [w for w in band.words if id(w) not in gone]))))
        logical.outside.extend(w for _, w in moved)
        logical.level_titles = rt.titles(logical, heading)
    rt.carry_amounts(logicals)
    return logicals + left_out
