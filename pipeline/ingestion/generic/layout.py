from __future__ import annotations

from collections import defaultdict
from contextvars import ContextVar
from functools import lru_cache
from dataclasses import dataclass, field, replace
import re
import unicodedata

from ingestion.generic.patterns import document_quirk, load as load_pattern
from ingestion.generic.observe import Page, Rule, Word

AMOUNT = re.compile(r'[△▲\-]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)')
DASHES = {'－', '―', '—', '-', 'ー'}
SIGNS = {'△', '▲'}
SUBJECT_LEVELS = ('款', '項', '目')
TITLE = re.compile(r'^(?:第?([0-9]+)款|[(（]款[)）]([0-9]+))([^(（0-9]+)')
REPEATED_HEADER = .6
UNIT = re.compile(r'単位\s*[:：]?\s*(百万円|千円|円)')
UNIT_CELL = re.compile(r'^[(（]?(百万円|千円|円)[)）]?$')
PAREN_LABEL = re.compile(r'^[（(][^()（）]+[)）]$')
HEADER_UNIT = re.compile(r'[(（](?:百万円|千円|円)[)）]$')
FOLIO = re.compile(r'[-－―][0-9]+[-－―]')
HEAD_COUNT_END = re.compile(r'(?<![0-9,(])[0-9]+(?:,[0-9]{3})*人(?:\([0-9]+(?:,[0-9]{3})*人\))?※?$')
DEPARTMENT_LINE = re.compile(r'^(?:【[^【】]+】|】)(?:<[0-9,]+>)?$')
DAI_FOLLOW = r'(?![款項目節のはをがでともやかへよまに第]|及び|並びに|又は|若しくは|ないし|乃至|または|あるいは|或いは|もしくは)(?=\S)'


def unparen(label: str) -> str | None:
    return label[1:-1] if PAREN_LABEL.fullmatch(label) else None


@lru_cache(maxsize=2 ** 16)
def normalize(text: str) -> str:
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', text))


@lru_cache(maxsize=2 ** 16)
def is_amount(text: str) -> bool:
    text = normalize(text)
    return text in {normalize(d) for d in DASHES} or AMOUNT.fullmatch(text) is not None


@dataclass
class Glyph:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float
    page: int
    offset: float

    @property
    def original(self) -> tuple[float, float, float, float]:
        return self.x0 - self.offset, self.y0, self.x1 - self.offset, self.y1


@dataclass
class Band:
    x0: float
    x1: float
    page: int
    header: tuple[str, ...]
    rows: list[float]
    body_top: float
    body_bottom: float
    words: list[Glyph] = field(default_factory=list)
    kind: str | None = None
    spans: list[tuple[float, float, str]] = field(default_factory=list)
    offset: float = 0.0
    lift: float = 0.0
    top: float | None = None
    left_rules: list[tuple[float, float]] = field(default_factory=list)
    unit_mark: str | None = None
    axis_header: str | None = None
    ignored: bool = False
    inline_free: bool = False
    inline: bool = False
    excluded: dict | None = None
    stripped_codes: bool = False
    staircase: bool = False
    lines: tuple[str, ...] | None = None
    line_pitch: float | None = None
    extents: list[tuple[float, float]] = field(default_factory=list)

    @property
    def center(self) -> float:
        return (self.x0 + self.x1) / 2


@dataclass
class Logical:
    pages: list[int]
    bands: list[Band]
    unit: str | None
    outside: list[Glyph]
    ocr: bool = False
    column_units: dict[str, str] = field(default_factory=dict)
    foot: dict[int, list] = field(default_factory=dict)
    level_titles: list | None = None
    reprints: bool = True
    excluded: list = field(default_factory=list)
    opening: bool = field(default=False, compare=False, repr=False)

    def unit_of(self, header: str) -> str | None:
        mark = max((k for k in self.column_units if header == k or header.startswith(k + '／')), key=len, default=None)
        return self.column_units[mark] if mark else self.unit

    def below_foot(self, glyph: Glyph) -> bool:
        spans = self.foot.get(glyph.page)
        if not spans:
            return False
        centre = (glyph.x0 + glyph.x1) / 2
        bottoms = [bottom for left, right, bottom in spans if left <= centre <= right]
        return glyph.y0 > (min(bottoms) if bottoms else max(bottom for *_, bottom in spans))

    @property
    def titles(self) -> list[tuple[str, str, list[Glyph]]]:
        found = []
        for line in lines(self.outside):
            if any(self.below_foot(g) for g in line):
                continue
            match = TITLE.match(normalize(text(line)))
            if match:
                found.append((match.group(1) or match.group(2), match.group(3), line))
            elif (bare := _document_quirk('unnumbered_titles')) is not None \
                    and (name := bare.module.kan_title(normalize(text(line)))) is not None:
                found.append((None, name, line))
        return found


def _document_quirk(name: str):
    from ingestion.generic.patterns import document_quirk
    return document_quirk(name)


def _crosses(rule: Rule, y: float) -> bool:
    return rule.y0 - 1 <= y <= rule.y1 + 1


def _covers(rule: Rule, x: float) -> bool:
    return rule.x0 - 1 <= x <= rule.x1 + 1


def split_at_rules(word: Word, verticals: list[Rule]) -> list[Word]:
    y = (word.y0 + word.y1) / 2
    cuts = sorted(r.x0 for r in verticals if word.x0 + 1 < r.x0 < word.x1 - 1 and _crosses(r, y))
    if not cuts or len(word.text) < 2:
        return [word]
    width = (word.x1 - word.x0) / len(word.text)
    pieces, start = [], 0
    for cut in cuts + [word.x1 + 1]:
        end = len(word.text) if cut > word.x1 else max(start, min(len(word.text), round((cut - word.x0) / width)))
        if end > start:
            pieces.append(Word(word.text[start:end], word.x0 + start * width, word.y0,
                               word.x0 + end * width, word.y1))
        start = end
    return pieces


def repeated_header(page: Page, frame, header_bottom: float, body: list[tuple[int, Word]], header: set[str]) -> set[int]:
    x0, x1, top, bottom, _ = frame
    full = sorted(h.y0 for h in page.rules if not h.vertical and h.x0 <= x0 + 3 and h.x1 >= x1 - 3
                  and header_bottom + 1 < h.y0 <= bottom + 1)
    rows = list(zip([header_bottom] + full, full))
    inside = lambda w, a, b: x0 < (w.x0 + w.x1) / 2 < x1 and a < (w.y0 + w.y1) / 2 < b
    characters = document_quirk('header_characters')
    known = (lambda text: characters.module.matches(text, header)) if characters is not None else (lambda text: text in header)
    skip: set[int] = set()
    for number, (upper, lower) in enumerate(rows):
        words = [(i, w) for i, w in body if inside(w, upper, lower)]
        if len(words) < 4 or sum(known(normalize(w.text)) for _, w in words) < REPEATED_HEADER * len(words):
            continue
        if any(re.fullmatch(r'[△▲]?[0-9]{1,3}(?:,[0-9]{3})+', normalize(w.text)) for _, w in words):
            continue
        skip.update(i for i, _ in words)
        if number:
            above = [(i, w) for i, w in body if inside(w, *rows[number - 1])]
            if above and (TITLE.match(normalize(reading([w for _, w in above])))
                          or (document_quirk('uncoded_titles') is not None
                              and not any(re.search(r'[0-9０-９]', w.text) for _, w in above))):
                skip.update(i for i, _ in above)
    return skip


def split_digits_at_rules(word: Word, verticals: list[Rule]) -> list[Word]:
    raw = normalize(word.text)
    if len(word.text) < 2 or not raw.isdigit():
        return [word]
    width = (word.x1 - word.x0) / len(word.text)
    y = (word.y0 + word.y1) / 2
    cuts = [r for r in verticals if word.x0 + 1 < r.x0 < word.x1 - 1 and _crosses(r, y)
            and abs((r.x0 - word.x0) / width - round((r.x0 - word.x0) / width)) * width <= 1]
    return split_at_rules(word, cuts) if cuts else [word]


def split_text_at_rules(word, verticals):
    return load_pattern("repairs", "split_at_rules").split_text_at_rules(word, verticals)

def _width(char: str) -> float:
    return .5 if ord(char) < 128 else 1.0


def reading(words: list[Word]) -> str:
    rows: list[list[Word]] = []
    for word in sorted(words, key=lambda w: ((w.y0 + w.y1) / 2, w.x0)):
        if rows:
            last = rows[-1][-1]
            if min(last.y1, word.y1) - max(last.y0, word.y0) >= .5 * min(last.y1 - last.y0, word.y1 - word.y0):
                rows[-1].append(word)
                continue
        rows.append([word])
    return ''.join(w.text for row in rows for w in sorted(row, key=lambda w: w.x0))


def _frames(page: Page, spread: dict | None = None,
            staircase: bool = False, open_frame: bool = False) -> list[tuple[float, float, float, float, list[float]]]:
    horizontals = _joined([r for r in page.rules if not r.vertical])
    drawn: dict[float, float] = defaultdict(float)
    for r in page.rules:
        if r.vertical:
            drawn[round(r.x0, 1)] += r.y1 - r.y0
    xs = {x for x, length in drawn.items() if length > 39.9}
    if (short := document_quirk('short_staircase_rules')) is not None:
        xs |= short.module.edges(page)
    if spread is not None:
        gutter = page.width * spread['gutter']
        endpoints: dict[float, list[float]] = defaultdict(list)
        for rule in horizontals:
            for x in (rule.x0, rule.x1):
                endpoints[round(x, 1)].append(rule.y0)
        repeated = [x for x, ys in endpoints.items() if max(ys) - min(ys) > 40]
        edges = (max((x for x in repeated if x < gutter), default=None),
                 min((x for x in repeated if x > gutter), default=None))
        xs.update(x for x in edges if x is not None)
    xs = sorted(xs)
    apart = document_quirk('stacked_tables_apart')
    edges: list[float] = []
    for x in xs:
        if not edges or (x - edges[-1] > 3 and not (apart is not None and apart.module.one_edge(page, edges[-1], x))):
            edges.append(x)
    spans: dict[float, list[tuple[float, float]]] = defaultdict(list)
    if open_frame:
        for r in page.rules:
            if r.vertical:
                spans[round(r.x0, 1)].append((r.y0, r.y1))
    frames, current = [], []
    for left, right in zip(edges, edges[1:]):
        middle = (left + right) / 2
        inside = [h for h in horizontals if _covers(h, middle)]
        beside = open_frame and any(min(a1, b1) - max(a0, b0) > 40 for a0, a1 in spans[round(left, 1)]
                                    for b0, b1 in spans[round(right, 1)])
        if len(inside) >= (1 if open_frame else 2) or beside:
            if not current:
                current = [left]
            current.append(right)
        elif current:
            frames.append(current); current = []
    if current:
        frames.append(current)
    result = []
    for frame in frames:
        middle = [(a + b) / 2 for a, b in zip(frame, frame[1:])]
        spanning = [h for h in horizontals if all(_covers(h, m) for m in middle)]
        if len(spanning) < 2:
            spanning = [h for h in horizontals if sum(1 for m in middle if _covers(h, m)) >= max(2, .6 * len(middle))]
        edges_drawn = [r for r in page.rules if r.vertical and r.y1 - r.y0 > 40
                       and any(abs(r.x0 - x) <= 3 for x in (frame[0], frame[-1]))] if open_frame else []
        if len(spanning) < 2 and not edges_drawn:
            continue
        bottom = max([h.y0 for h in spanning] + [r.y1 for r in edges_drawn])
        top = min([h.y0 for h in spanning] + [r.y0 for r in edges_drawn])
        if (unruled := document_quirk('unruled_frame_top')) is not None:
            top = unruled.module.top(page, frame, top)
        if (skewed := document_quirk('skewed_frames')) is not None:
            bottom = skewed.module.bottom(page, frame, middle, horizontals, bottom)
            top = skewed.module.top(page, frame, middle, horizontals, top)
        if staircase:
            end = min(max((r.y1 for r in page.rules if r.vertical and abs(r.x0 - x) <= 3), default=bottom)
                      for x in (frame[0], frame[-1]))
            bottom = max([h.y0 for h in horizontals if bottom < h.y0 <= end + 2 and h.x0 < frame[-1] and h.x1 > frame[0]
                          and (abs(h.y0 - end) <= 2 or sum(1 for m in middle if _covers(h, m)) >= max(2, .6 * len(middle)))]
                         or [bottom])
        result.append((frame[0], frame[-1], top, bottom, frame))
    merged: list = []
    for frame in result:
        if merged and abs(frame[2] - merged[-1][2]) <= 2 and abs(frame[3] - merged[-1][3]) <= 2 \
                and 0 < frame[0] - merged[-1][1] <= 200 and sum(
                    1 for w in page.words if merged[-1][1] < (w.x0 + w.x1) / 2 < frame[0]
                    and frame[2] < w.y0 < frame[3] and re.search(r'[0-9０-９]', w.text)) >= 5:
            previous = merged.pop()
            merged.append((previous[0], frame[1], previous[2], previous[3], previous[4] + frame[4]))
        else:
            merged.append(frame)
    return merged


def _joined(horizontals):
    joined = []
    for rule in sorted(horizontals, key=lambda r: (r.y0, r.x0)):
        last = next((j for j in reversed(joined) if abs(j.y0 - rule.y0) <= 1.5
                     and rule.x0 <= j.x1 + 1 and j.x0 <= rule.x1 + 1), None)
        if last is not None:
            joined[joined.index(last)] = replace(last, x0=min(last.x0, rule.x0), x1=max(last.x1, rule.x1))
        else:
            joined.append(rule)
    return joined


TURNED_TAIL = re.compile(r'.{0,11}[金料費酬]')
HEADING_OF_MONEY = re.compile(r'(?:予備|継続|(?:繰越)?明許|諸)費|(?:国庫|[国都道府県]{1,3})?支出金|.*(?:地方債|財源|予算|区分).*')


def _turned_tail(words: list[Word]) -> bool:
    if not words or max(w.x1 for w in words) - min(w.x0 for w in words) > 8 * max(w.y1 - w.y0 for w in words):
        return False
    shown = normalize(reading(words))
    return TURNED_TAIL.fullmatch(shown) is not None and HEADING_OF_MONEY.fullmatch(shown) is None


def _header_bottom(page: Page, frame, one_row: bool = False, title: bool = False) -> float:
    x0, x1, top, bottom, _ = frame
    horizontals = _joined([r for r in page.rules if not r.vertical])
    apart = document_quirk('stacked_tables_apart')
    reach = apart.module.reach(page, frame) if apart is not None else 3
    full = sorted(h.y0 for h in horizontals
                  if h.x0 <= x0 + reach and h.x1 >= x1 - reach and top - 1 <= h.y0 <= bottom + 1)
    inside = lambda ys: len(ys) >= 2 and any(top + 1 < y < bottom - 1 for y in ys)
    if not inside(full):
        full = sorted(h.y0 for h in horizontals
                      if h.x0 <= x0 + reach and h.x1 - x0 >= .6 * (x1 - x0) and top - 1 <= h.y0 <= bottom + 1)
    if not inside(full):
        full = sorted({h.y0 for h in horizontals if (h.x0 <= x0 + 3 or h.x1 >= x1 - 3) and top - 1 <= h.y0 <= bottom + 1})
    above = top + 1
    if title and (opening := [y for y in full if top + 1 < y]) and not any(
            r.vertical and x0 + 3 < r.x0 < x1 - 3 and r.y0 < (top + opening[0]) / 2 < r.y1 for r in page.rules):
        above = opening[0]
    digits = [w.y0 for w in page.words if x0 < (w.x0 + w.x1) / 2 < x1 and above < w.y0 < bottom
              and re.search(r'[0-9０-９]', w.text)]
    first = min(digits) if digits else bottom
    candidates = [y for y in full if top + 1 < y <= first + 1]
    if one_row:
        candidates = [y for y in candidates if above < y][:1]
    if candidates:
        wide = [h.y0 for h in horizontals if h.x0 <= x0 + reach and h.x1 - x0 >= .6 * (x1 - x0) and top + 1 < h.y0 < candidates[-1] - 1]
        if wide:
            row = [w for w in page.words if x0 < (w.x0 + w.x1) / 2 < x1 and max(wide) < (w.y0 + w.y1) / 2 < candidates[-1]]
            first_line = [w for w in row if w.y0 <= min(v.y1 for v in row)] if row else []
            if first_line and all(normalize(w.text) in ('千円', '円') for w in first_line):
                return max(wide)
    row = [w for w in page.words if x0 < (w.x0 + w.x1) / 2 < x1 and candidates[-2] < (w.y0 + w.y1) / 2 < candidates[-1]] if len(candidates) > 1 else []
    if row and min(w.x0 for w in row) > x0 + .25 * (x1 - x0) and _turned_tail(row):
        return candidates[-2]
    if candidates:
        return candidates[-1]
    if (skewed := document_quirk('skewed_frames')) is not None and (wide := skewed.module.header_bottom(horizontals, frame, reach, first)):
        return wide
    return full[1] if len(full) > 1 else top


def level_cells(cells: list[tuple[tuple, str]], edges: list[float], levels: str = '款項目') -> list[tuple[tuple, str]]:
    result = []
    for key, value in cells:
        inner = [(left, right) for left, right in zip(edges, edges[1:]) if key[0] - 1 <= left and right <= key[1] + 1]
        if value.startswith('科目款'):
            value = value.removeprefix('科目')
        four = levels == '款項目節' and '節' in value and len(inner) == 4
        if levels == '款項目名' and value == '款項目' and len(inner) == 4:
            result.extend(((left, right, key[2], key[3]), level)
                          for (left, right), level in zip(inner, ('款', '項', '目', value)))
        elif levels == '款項目事務事業' and value == levels and len(inner) == 4:
            result.extend(((left, right, key[2], key[3]), level)
                          for (left, right), level in zip(inner, ('款', '項', '目', '事務事業')))
        elif (value.startswith('款') and set(value) <= set(levels) and len(set(value)) == len(value)
                and (len(inner) in (2, 3) or four) and len(value) <= len(inner)):
            result.extend(((left, right, key[2], key[3]), level) for (left, right), level in zip(inner, levels))
        elif value == '項目' and len(inner) == 2 and levels.startswith('款項目'):
            result.extend(((left, right, key[2], key[3]), level) for (left, right), level in zip(inner, '項目'))
        else:
            result.append((key, value))
    return result


def page_bands(page: Page, spread: dict | None = None,
               header: dict | None = None, split_text: bool = False,
               row_gaps: bool = False, carry: list | None = None,
               headings: dict | None = None) -> tuple[list[Band], list[Word]]:
    if (broken := document_quirk('broken_column_rules')) is not None:
        page = broken.module.repaired(page, spread, header)
    verticals = [r for r in page.rules if r.vertical]
    horizontals = [r for r in page.rules if not r.vertical]
    split = [(index, piece) for index, word in enumerate(page.words) for piece in split_at_rules(word, verticals)]
    used: set[int] = set()
    bands = []
    whole = list(enumerate(page.words))
    staircase = bool((header or {}).get('staircase'))
    one_row = document_quirk('one_row_header') is not None
    frames = _frames(page, spread, staircase, bool((header or {}).get('open_frame')))
    dropped, heading_words = under_other_headings(page, (header or {}).get('frame_headings'), headings)
    for frame in frames:
        x0, x1, top, bottom, edges = frame
        first_band = len(bands)
        header_bottom = _header_bottom(page, frame, one_row, bool((header or {}).get('ignore_frame_title')))
        title_ignored = bool((header or {}).get('ignore_frame_title'))
        known = _carried_header(page, frame, carry, header_bottom if title_ignored else None) if carry is not None else None
        if known is not None:
            header_bottom = top
        elif carry is not None and not title_ignored:
            header_bottom = _carried_bottom(page, frame, carry, header_bottom)
        cells: dict[tuple, list[Word]] = defaultdict(list)
        for index, word in split:
            cx, cy = (word.x0 + word.x1) / 2, (word.y0 + word.y1) / 2
            if not (x0 < cx < x1 and top < cy < header_bottom):
                continue
            left = max([r.x0 for r in verticals if r.x0 <= cx and _crosses(r, cy)] or [x0])
            right = min([r.x0 for r in verticals if r.x0 >= cx and _crosses(r, cy)] or [x1])
            upper = max([h.y0 for h in horizontals if h.y0 <= cy and _covers(h, cx)] or [top])
            lower = min([h.y0 for h in horizontals if h.y0 >= cy and _covers(h, cx)] or [header_bottom])
            if title_ignored and left <= x0 + 3 and right >= x1 - 3:
                continue
            used.add(index)
            cells[left, right, upper, lower].append(word)
        header_cells = sorted(((key, normalize(reading(ws))) for key, ws in cells.items()), key=lambda c: c[0][2])
        if document_quirk('unruled_stacked_headings') is not None:
            tops = {key: min(w.y0 for w in ws) for key, ws in cells.items()}
            header_cells = sorted(header_cells, key=lambda c: (c[0][2], tops[c[0]]))
        if staircase:
            levels = (header or {})['staircase']
            header_cells = level_cells(header_cells, edges, levels if isinstance(levels, str) else '款項目')
        if known is not None:
            header_cells = known
        elif carry is not None and header_cells:
            carry.append((edges, header_bottom - top, header_cells,
                          {normalize(w.text) for ws in cells.values() for w in ws}))
        if (diagonal := document_quirk('diagonal_header_cells')) is not None:
            header_cells = diagonal.module.adjust(header_cells, page, frame, header_bottom)
        covering_of = lambda middle: [(key, text) for key, text in header_cells if key[0] - 1 <= middle <= key[1] + 1 and text]
        subject = [bool(c) and c[-1][1] in SUBJECT_LEVELS
                   for c in (covering_of((left + right) / 2) for left, right in zip(edges, edges[1:]))]
        between = [r for x, a, b in zip(edges[1:-1], subject, subject[1:]) if a and b
                   for r in verticals if abs(r.x0 - x) <= 3]
        body = [(index, piece) for index, word in whole for part in (split_text_at_rules(word, verticals) if split_text else [word])
                for piece in split_digits_at_rules(part, between)]
        if dropped or heading_words:
            body = [(index, word) for index, word in body if index not in heading_words
                    and not any(a <= (word.y0 + word.y1) / 2 < b for a, b in dropped)]
        skip = repeated_header(page, frame, header_bottom, body, {normalize(w.text) for ws in cells.values() for w in ws})
        carried = run_on_starts(body, verticals) if row_gaps else {}
        for left, right in zip(edges, edges[1:]):
            middle = (left + right) / 2
            covering = covering_of(middle)
            rows = sorted(h.y0 for h in horizontals if _covers(h, middle) and header_bottom - 1 <= h.y0 <= bottom + 1)
            marks = [text for _, text in covering if UNIT_CELL.match(text)]
            covering = [(key, text) for key, text in covering if not UNIT_CELL.match(text)]
            band = Band(left, right, page.number, tuple(text for _, text in covering), rows, header_bottom, bottom,
                        spans=[(key[0], key[1], text) for key, text in covering], top=top,
                        left_rules=[(r.y0, r.y1) for r in verticals if abs(r.x0 - left) <= 3],
                        unit_mark=UNIT_CELL.match(marks[-1]).group(1) if marks else None, staircase=staircase)
            for index, word in body:
                if index in skip or (staircase and FOLIO.fullmatch(normalize(word.text))):
                    continue
                sx, cy = word.x0 + min(2, (word.x1 - word.x0) / 2), (word.y0 + word.y1) / 2
                sx = carried.get(id(word), sx)
                if re.match(r'^[△▲]|.*,[0-9]{3}', word.text) and is_amount(word.text):
                    sx = (word.x0 + word.x1) / 2
                if left < sx < right and header_bottom < cy < bottom:
                    band.words.append(Glyph(word.text, word.x0, word.y0, word.x1, word.y1, page.number, 0))
                    used.add(index)
            bands.append(band)
        if headings is not None:
            headings.setdefault('regions', []).extend(
                {'kind': '別の表', 'reason': FRAME_HEADINGS_REASON, 'page': page.number,
                 'bbox': [x0, max(a, header_bottom), x1, min(b, bottom)]}
                for a, b in dropped if max(a, header_bottom) < min(b, bottom))
        for heading in (header or {}).get('merged_cells', []):
            bands.extend(merged_cells(bands[first_band:], heading, verticals))
    outside = [w for i, w in enumerate(page.words) if i not in used]
    return bands, outside


FRAME_HEADINGS_REASON = '同じ枠に印字された別の見出しの下の行（収入、または別の区分の支出）。この表の金額ではない。'


def under_other_headings(page: Page, setting: dict | None, state: dict | None) -> tuple[list[tuple[float, float]], set[int]]:
    if not setting:
        return [], set()
    levels = [{normalize(h).replace(' ', '') for h in level} for level in setting['levels']]
    keep = [normalize(h).replace(' ', '') for h in setting['keep']]
    state = state if state is not None else {}
    found, heading_words = [], set()
    glyphs = [Glyph(w.text, w.x0, w.y0, w.x1, w.y1, page.number, 0) for w in page.words]
    index = {id(g): i for i, g in enumerate(glyphs)}
    for line in lines(glyphs):
        said = ''.join(normalize(g.text) for g in sorted(line, key=lambda g: g.x0)).replace(' ', '')
        said = UNIT_NOTE.sub('', said)
        level = next((i for i, names in enumerate(levels) if said in names), None)
        if level is not None:
            found.append((min(g.y0 for g in line), max(g.y1 for g in line), level, said, line))
    found.sort(key=lambda f: f[0])
    reads = lambda: [state.get(i) for i in range(len(levels))] == keep
    dropped, start, kept = [], float('-inf'), reads()
    def drop(end: float) -> None:
        dropped[-1:] = [(dropped[-1][0], end)] if dropped and dropped[-1][1] == start else [*dropped[-1:], (start, end)]

    for top, bottom, level, said, line in found:
        if not kept:
            drop(top)
        state[level] = said
        for deeper in range(level + 1, len(levels)):
            state.pop(deeper, None)
        start, kept = top, reads()
        heading_words |= {index[id(g)] for g in line}
    if not kept:
        drop(float('inf'))
    return dropped, heading_words


UNIT_NOTE = re.compile(r'[(（]単位[:：]?[^)）]*[)）]$')


def _carried_header(page: Page, frame, carry: list, below: float | None = None) -> list | None:
    x0, x1, top, _, edges = frame
    for known_edges, height, cells, words in reversed(carry):
        if len(known_edges) != len(edges) or any(abs(a - b) > 2 for a, b in zip(known_edges, edges)):
            continue
        printed = {normalize(w.text) for w in page.words
                   if x0 < (w.x0 + w.x1) / 2 < x1 and top < (w.y0 + w.y1) / 2 < max(top + height, below or top)}
        return None if len(printed & words) * 2 >= len(words) else cells
    return None


def _carried_bottom(page: Page, frame, carry: list, bottom: float) -> float:
    x0, x1, top, _, edges = frame
    for known_edges, height, _, _ in reversed(carry):
        if len(known_edges) != len(edges) or any(abs(a - b) > 2 for a, b in zip(known_edges, edges)):
            continue
        if bottom - top > height + 2 and any(abs(r.y0 - (top + height)) <= 1.5 and r.x0 <= x0 + 3 and r.x1 >= x1 - 3
                                             for r in _joined([r for r in page.rules if not r.vertical])):
            return top + height
        return bottom
    return bottom


def merged_cells(frame_bands: list[Band], heading: str, verticals: list[Rule]) -> list[Band]:
    group = [b for b in frame_bands if len(b.header) > 1 and b.header[0] == heading]
    if len(group) == 1:
        group[0].header, group[0].spans = (heading,), [(group[0].x0, group[0].x1, heading)]
    if len(group) < 2:
        return []
    inner = [b.x0 for b in group[1:]]
    first = group[0]
    merged = Band(first.x0, group[-1].x1, first.page, (heading,), sorted({r for b in group for r in b.rows}),
                  first.body_top, first.body_bottom, spans=[(first.x0, group[-1].x1, heading)], top=first.top,
                  left_rules=first.left_rules, staircase=first.staircase)
    for band in group:
        kept = []
        for word in band.words:
            middle = (word.y0 + word.y1) / 2
            crossed = any(abs(rule.x0 - x) <= 3 and _crosses(rule, middle) for rule in verticals for x in inner)
            (kept if crossed else merged.words).append(word)
        band.words = kept
    return [merged]


def run_on_starts(body: list[tuple[int, Word]], verticals: list[Rule]) -> dict[int, float]:
    centre = lambda w: (w.y0 + w.y1) / 2
    ends: dict[int, list[Word]] = {}
    for _, word in body:
        if not is_amount(word.text):
            ends.setdefault(round(word.x1), []).append(word)
    starts: dict[int, float] = {}
    for word in sorted((w for _, w in body if not is_amount(w.text)), key=lambda w: w.x0):
        cy = centre(word)
        touching = [b for x in range(round(word.x0) - 1, round(word.x0) + 2) for b in ends.get(x, ())
                    if b is not word and abs(centre(b) - cy) <= 1 and -.5 <= word.x0 - b.x1 <= .5]
        if not touching:
            continue
        before = min(touching, key=lambda b: (abs(centre(b) - cy), abs(word.x0 - b.x1)))
        if any(before.x0 + 1 < r.x0 < word.x0 + min(2, (word.x1 - word.x0) / 2) + 1 and _crosses(r, cy) for r in verticals):
            continue
        starts[id(word)] = starts.get(id(before), before.x0 + min(2, (before.x1 - before.x0) / 2))
    return starts


LINE_TOLERANCE: ContextVar[float] = ContextVar('line_tolerance', default=2.0)
SKEWED_LINE_TOLERANCE = 4.0


def lines(words: list[Glyph], tolerance: float | None = None) -> list[list[Glyph]]:
    if tolerance is None:
        tolerance = LINE_TOLERANCE.get()
    result: list[list[Glyph]] = []
    for word in sorted(words, key=lambda w: ((w.y0 + w.y1) / 2, w.x0)):
        cy = (word.y0 + word.y1) / 2
        if result and abs(cy - sum((w.y0 + w.y1) / 2 for w in result[-1]) / len(result[-1])) <= tolerance:
            result[-1].append(word)
        else:
            result.append([word])
    return [sorted(line, key=lambda w: w.x0) for line in result]


def runs(line: list[Glyph], gap: float = 2.5) -> list[list[Glyph]]:
    result: list[list[Glyph]] = []
    for word in line:
        if result and word.x0 - result[-1][-1].x1 <= gap:
            result[-1].append(word)
        else:
            result.append([word])
    return result


def text(words: list[Glyph]) -> str:
    return ''.join(w.text for w in words)


SPREAD_ROW_MATCH = 0.6
SPREAD_MAX_SHIFT = 8.0


def _subject(band: Band) -> bool:
    return bool(band.header) and (band.header[-1] in SUBJECT_LEVELS or '科目' in band.header[0])


def same_rows(left: Page, right: Page, far_shift: float | None = None) -> bool:
    rows = lambda page: sorted({round(r.y0, 1) for r in page.rules if not r.vertical and r.x1 - r.x0 > 50})
    a, b = rows(left), rows(right)
    if not a or not b:
        return False
    shorter, longer = (a, b) if len(a) <= len(b) else (b, a)
    if (scaled := document_quirk('scaled_spread_pages')) is not None and scaled.module.matches(shorter, longer) / len(shorter) >= SPREAD_ROW_MATCH:
        return True
    if (framed := document_quirk('framed_spread_pages')) is not None and framed.module.matches(a, b):
        return True
    if (drifting := document_quirk('drifting_spread_rows')) is not None:
        return drifting.module.matches(shorter, longer) / len(shorter) >= SPREAD_ROW_MATCH
    found, _ = _row_shift(shorter, longer, SPREAD_MAX_SHIFT if far_shift is None else far_shift)
    return found / len(shorter) >= SPREAD_ROW_MATCH


def _row_shift(shorter: list[float], longer: list[float], reach: float) -> tuple[int, float]:
    shifts = {round(y - x, 1) for x in shorter for y in longer if abs(y - x) <= reach} or {0.0}
    return max((sum(1 for x in shorter if any(abs(x + shift - y) <= 1.0 for y in longer)), shift) for shift in sorted(shifts))


@lru_cache(maxsize=1)
def kind_headings() -> tuple[str, ...]:
    from ingestion.lib.node_tables import phase_dictionary
    return tuple(sorted({heading.split('／')[-1] for _, heading in phase_dictionary()} - {''}, key=lambda h: (-len(h), h)))


def kind_heading(label: str, heading: str = '') -> str | None:
    own = normalize(heading).replace('及び', '')
    for candidate in (label, unparen(label)):
        if candidate is None:
            continue
        if (found := _kind_heading(candidate.replace('及び', ''), own)) is not None:
            return found
    return None


def _kind_heading(key: str, own: str) -> str | None:
    for found in ([h for h in kind_headings() if h.replace('及び', '') == key],
                  [h for h in kind_headings() if len(key) >= 2 and h.replace('及び', '').startswith(key) and h.replace('及び', '') in own]):
        if found:
            longest = max(found, key=len)
            return longest if all(h in longest for h in found) else None
    head, mark, tail = key.partition('等')
    if mark and len(head) >= 2 and len(tail) >= 2 and tail in own:
        found = [h for h in kind_headings() if h.replace('及び', '').startswith(head) and h.endswith(tail)]
        return found[0] if len(found) == 1 else None
    return None


def inline_kind(band: Band, line: list[Glyph]) -> bool:
    words = [normalize(text(run)) for run in runs(line)]
    names = [w for w in words if not is_amount(w) and w not in SIGNS and not UNIT_CELL.match(w)]
    return bool(names) and all(kind_heading(w, band.header[-1]) is not None for w in names)


def paren_kind_marker(line: str) -> bool:
    if not PAREN_LABEL.fullmatch(line):
        return False
    return any(line[1:-1].startswith(heading) for heading in kind_headings())


def classify(per_page: list[tuple[Page, list[Band], list[Word]]], columns: dict | None = None,
             ocr_pages: frozenset = frozenset()) -> None:
    stats: dict[tuple, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    zero_kinds = document_quirk('zero_kind_lines')
    ratios = document_quirk('ratio_bands')
    teaching = ocr_pages if any(page.number not in ocr_pages for page, _, _ in per_page) else frozenset()
    for page, bands, _ in per_page:
        if page.number in teaching:
            continue
        for band in bands:
            if ratios is not None and ratios.module.is_ratio(band):
                continue
            for line in lines(band.words):
                kinds = set()
                for run in runs(line):
                    value = normalize(text(run))
                    if value in SIGNS or UNIT_CELL.match(value):
                        continue
                    if not is_amount(value):
                        kinds.add('text')
                    elif ',' in value or len(value.lstrip('△▲-')) > 3:
                        kinds.add('grouped')
                    elif value.lstrip('△▲-') in ('0',) or value in {normalize(d) for d in DASHES}:
                        kinds.add('zero')
                    else:
                        kinds.add('code')
                counts = stats[band.header]
                if kinds == {'text'} and paren_kind_marker(normalize(text(line))):
                    continue
                counts['lines'] += 1
                amounted = 'grouped' in kinds or ('zero' in kinds and zero_kinds is not None)
                if len(band.header) > 1 and 'text' in kinds and amounted and inline_kind(band, line):
                    counts['inline'] += 1
                for kind in kinds:
                    counts[kind] += 1
    for _, bands, _ in per_page:
        for band in bands:
            if ratios is not None and ratios.module.is_ratio(band):
                band.kind, band.excluded = None, {'kind': '数量表', 'reason': ratios.module.REASON}
                continue
            counts = stats[band.header]
            if band.header and band.header[-1] in SUBJECT_LEVELS:
                band.kind = 'label'
            elif not counts['lines']:
                band.kind = None
            elif HEADER_UNIT.search(band.header[-1] if band.header else ''):
                band.kind = 'amount'
            elif counts['inline'] * 2 >= counts['lines']:
                band.kind, band.inline = 'amount', True
            elif counts['text'] * 2 >= counts['lines']:
                band.kind = 'label'
            elif counts['grouped'] or (counts['zero'] and not counts['code']):
                band.kind = 'amount'
            else:
                band.kind = 'label'
            setting = (columns or {}).get('／'.join(band.header))
            if setting is None and (partial := document_quirk('partial_headings')) is not None:
                setting = partial.module.declared(band.header, columns or {})
            setting = setting or {}
            band.kind = setting.get('kind', band.kind)
            if setting.get('heading'):
                band.header = band.header[:-1] + (setting['heading'],)
            if setting.get('within'):
                band.header = (setting['within'],) + band.header
            if setting.get('inline'):
                band.inline, band.inline_free = True, True
            if band.kind == 'ignore':
                band.kind, band.ignored = None, True
            band.axis_header = setting.get('axis_header')
            if setting.get('lines'):
                band.kind, band.lines = 'amount', tuple(setting['lines'])
                band.line_pitch = setting.get('line_pitch')
            band.excluded = setting.get('excluded') or band.excluded
            if band.excluded:
                band.kind = None


def logical_pages(pages: list[Page], *, columns: dict | None = None, spread: dict | None = None,
                  header: dict | None = None, split_text: bool = False, ocr_pages: frozenset = frozenset(),
                  row_gaps: bool = False) -> list[Logical]:
    carry = [] if (header or {}).get('carried') else None
    headings: dict | None = {} if (header or {}).get('frame_headings') else None
    per_page = [(page, *page_bands(page, spread, header, split_text, row_gaps and page.number not in ocr_pages, carry, headings))
                for page in pages]
    if ocr_pages:
        from ingestion.generic.scan import header_path
        printed = {part for page, bands, _ in per_page if page.number not in ocr_pages for band in bands for part in band.header}
        for page, bands, _ in per_page:
            if page.number in ocr_pages:
                for band in bands:
                    corrected = header_path(band.header)
                    band.header = band.header if set(band.header) <= printed else corrected
    classify(per_page, columns, ocr_pages)
    result: list[Logical] = []
    observed = {page.number: page for page, _, _ in per_page}
    far = document_quirk('far_shifted_spread_pages')
    far_reach = far.module.MAX_SHIFT if far is not None else None
    for page, bands, outside in per_page:
        unit = None
        for line in lines([Glyph(w.text, w.x0, w.y0, w.x1, w.y1, page.number, 0) for w in outside]):
            found = UNIT.search(normalize(text(line)))
            if found:
                unit = found.group(1)
        glyphs = [Glyph(w.text, w.x0, w.y0, w.x1, w.y1, page.number, 0) for w in outside]
        if not bands:
            continue
        foot = {page.number: [(b.x0, b.x1, b.body_bottom) for b in bands]}
        leftmost = min(bands, key=lambda b: b.x0)
        first = min([b for b in bands if b.header or b.words] or bands, key=lambda b: b.x0)
        previous_page = observed.get(result[-1].pages[-1]) if result else None
        continues = first.kind == 'amount' or (not any(_subject(b) for b in bands) and bool(result)
                                               and any(_subject(b) for b in result[-1].bands))
        if (continues and result and len(result[-1].pages) == 1
                and previous_page is not None and same_rows(previous_page, page, far_reach)):
            previous = result[-1]
            if far_reach is not None:
                rows = lambda p: sorted({round(r.y0, 1) for r in p.rules if not r.vertical and r.x1 - r.x0 > 50})
                _, lift = _row_shift(rows(page), rows(previous_page), far_reach)
                for band in bands:
                    band.lift = lift
            offset = max(b.x1 for b in previous.bands) + 10 - leftmost.x0
            for band in bands:
                band.x0 += offset; band.x1 += offset; band.offset = offset
                band.spans = [(a + offset, b + offset, t) for a, b, t in band.spans]
                for word in band.words:
                    word.x0 += offset; word.x1 += offset; word.offset = offset
            previous.pages.append(page.number)
            previous.bands.extend(bands)
            previous.unit = previous.unit or unit
            previous.outside.extend(glyphs)
            previous.foot.update(foot)
            previous.ocr = previous.ocr or page.number in ocr_pages
            continue
        result.append(Logical([page.number], bands, unit, glyphs, ocr=page.number in ocr_pages, foot=foot))
    for region in (headings or {}).get('regions', []):
        for logical in result:
            if region['page'] in logical.pages:
                logical.excluded.append(region)
                break
    if (shifted := document_quirk('shifted_pages')) is not None:
        shifted.module.align(result)
    return result
