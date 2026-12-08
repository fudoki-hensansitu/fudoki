from dataclasses import replace
import re

from ingestion.generic import layout
from ingestion.generic.layout import Band, Glyph, is_amount, lines, normalize, runs, text
from ingestion.generic.observe import Word
from ingestion.generic.patterns.layout import stacked_titles

HEADING = '説明'
REASON = ('説明の欄の最初の行に罫線で区切って印字された目の財源内訳（使用料及び手数料〜一般財源）を取り込まない。'
          '歳出の目の和は本年度予算額で確かめる。')
MARKED = re.compile(r'^(.*[0-9])千円$')


def unmarked(words: list[Glyph]) -> list[Glyph]:
    kept = []
    for word in words:
        shown = normalize(word.text)
        found = MARKED.match(shown)
        if shown == '千円':
            continue
        if found and len(shown) == len(word.text):
            keep = len(found.group(1))
            width = (word.x1 - word.x0) / len(word.text)
            word = Glyph(word.text[:keep], word.x0, word.y0, word.x0 + keep * width, word.y1, word.page, word.offset)
        kept.append(word)
    return kept


TITLE = re.compile(r'^[(（](款|項)[)）]([0-9]+)(.+)$')
MARK = re.compile(r'^([(（](?:款|項)[)）])\s*(?=[0-9])')
OVERRUN = 1.5
SNAP = 6
CODED = re.compile(r'^[0-9０-９(（〔［\[]')
ROW = 8
OVERHANG = 8


def explanation_bands(bands: list[Band]) -> dict[int, list[Band]]:
    setsu = [b for b in bands if b.header[:1] == ('節',) and normalize(b.header[-1]) == '金額']
    if not setsu:
        return {}
    edge = max(b.x1 for b in setsu) - 1
    found: dict[int, list[Band]] = {}
    for band in sorted(bands, key=lambda b: b.x0):
        if band.x0 >= edge:
            found.setdefault(band.page, []).append(band)
    return found


def funding_rows(cells: list[Band]) -> list[tuple[float, float]]:
    return merged_spans([(top, bottom) for band in cells[1:] for top, bottom in band.left_rules
                         if bottom > band.body_top + 1 and bottom - top >= ROW])


def reclaimed(logical: layout.Logical, cells: list[Band], verticals: list) -> list[Glyph]:
    first, last = cells[0], cells[-1]
    whole = replace(first, x1=last.x1)
    left, right = first.x0 - first.offset, last.x1 - first.offset
    back = [g for g in logical.outside if g.page == first.page and left <= (g.x0 + g.x1) / 2 <= right
            and first.body_top <= (g.y0 + g.y1) / 2 <= first.body_bottom
            and not stacked_titles.between_tables(Glyph(g.text, g.x0 + first.offset, g.y0, g.x1 + first.offset, g.y1,
                                                        g.page, first.offset), whole, verticals)]
    gone = {id(g) for g in back}
    logical.outside = [g for g in logical.outside if id(g) not in gone]
    return [Glyph(g.text, g.x0 + first.offset, g.y0, g.x1 + first.offset, g.y1, g.page, first.offset) for g in back]


def figure_rows(words: list[Glyph]) -> list[tuple[float, float]]:
    found = []
    for line in lines(words):
        shown = [normalize(glyph.text) for glyph in line]
        figures = [value for value in shown if is_amount(value)]
        if len(figures) >= 3 and all(is_amount(value) or value == '千円' for value in shown):
            found.append((min(g.y0 for g in line), max(g.y1 for g in line)))
    return found


def merged_spans(spans: list[tuple[float, float]]) -> list[tuple[float, float]]:
    merged: list[list[float]] = []
    for top, bottom in sorted(spans):
        if merged and top <= merged[-1][1] + 1:
            merged[-1][1] = max(merged[-1][1], bottom)
        else:
            merged.append([top, bottom])
    return [(top, bottom) for top, bottom in merged]


def merge(logical: layout.Logical, cells: list[Band], verticals: list) -> list[Band]:
    words = [w for band in cells for w in band.words] + reclaimed(logical, cells, verticals)
    rows = merged_spans(funding_rows(cells) + figure_rows(words))

    def funding(word: Glyph) -> bool:
        middle = (word.y0 + word.y1) / 2
        return any(top - 1 <= middle <= bottom + 1 for top, bottom in rows)

    first, last = cells[0], cells[-1]
    common = set(first.rows).intersection(*(band.rows for band in cells[1:]))
    explanation = replace(first, x1=last.x1, header=(HEADING,), rows=sorted(common), kind='label', spans=[],
                          words=unmarked(sorted((w for w in words if not funding(w)), key=lambda w: (w.y0, w.x0))),
                          left_rules=list(first.left_rules), excluded=None, inline=False, inline_free=False)
    excluded = []
    for top, bottom in rows:
        held = [w for w in words if top - 1 <= (w.y0 + w.y1) / 2 <= bottom + 1]
        x0 = min([first.x0, *(w.x0 for w in held)]) - first.offset
        x1 = max([last.x1, *(w.x1 for w in held)]) - first.offset + OVERHANG
        excluded.append(replace(first, x1=last.x1, header=(HEADING, '財源内訳'), rows=[], words=[], kind=None,
                                spans=[], excluded={'kind': '財源内訳', 'reason': REASON, 'page': first.page,
                                                    'bbox': [x0, top - 1, x1, bottom + 1]}))
    return [explanation, *excluded]


def snapped(band: Band) -> Band:
    found = [line for line in lines(band.words) if line and not CODED.match(normalize(line[0].text))
             and is_amount(normalize(text(runs(line)[-1]))) and len(runs(line)) > 1]
    starts = sorted(line[0].x0 for line in found)
    groups: list[list[float]] = []
    for x in starts:
        if groups and x - groups[-1][-1] <= SNAP:
            groups[-1].append(x)
        else:
            groups.append([x])
    target = {x: group[0] for group in groups for x in group}
    moved = {id(line[0]): target[line[0].x0] for line in found}
    words = [Glyph(w.text, moved[id(w)], w.y0, w.x1, w.y1, w.page, w.offset) if id(w) in moved else w for w in band.words]
    return replace(band, words=words)


def aligned(band: Band, x0: float) -> Band:
    shift = x0 - band.x0
    words = [Glyph(w.text, w.x0 + shift, w.y0, w.x1 + shift, w.y1, w.page, w.offset + shift) for w in band.words]
    return replace(band, x0=band.x0 + shift, x1=band.x1 + shift, offset=band.offset + shift, words=words)


def marked_apart(word: Word) -> list[Word]:
    found = MARK.match(word.text)
    if not found:
        return [word]
    width = (word.x1 - word.x0) / len(word.text)
    cut = word.x0 + found.end(1) * width
    rest = word.text[found.end():]
    return [Word(found.group(1), word.x0, word.y0, cut, word.y1),
            Word(rest, word.x0 + found.end() * width, word.y0, word.x1, word.y1)]


def fit_digits(page) -> None:
    verticals = [rule for rule in page.rules if rule.vertical]
    words = []
    for word in (piece for whole in page.words for piece in marked_apart(whole)):
        pieces = layout.split_at_rules(word, verticals) if len(word.text) > 1 and normalize(word.text).isdigit() else [word]
        for piece in pieces:
            middle = (piece.y0 + piece.y1) / 2
            edge = min((rule.x0 for rule in verticals if piece.x1 - OVERRUN <= rule.x0 < piece.x1
                        and rule.x0 > piece.x0 + 1 and layout._crosses(rule, middle)), default=None)
            if edge is not None and any(c.isdigit() for c in normalize(piece.text)):
                piece = Word(piece.text, piece.x0, piece.y0, edge - .1, piece.y1)
            words.append(piece)
    page.words = words


def titles(logical: layout.Logical) -> list[tuple]:
    found = []
    pages = sorted({g.page for g in logical.outside})
    for line in (line for page in pages for line in lines([g for g in logical.outside if g.page == page])):
        if any(logical.below_foot(g) for g in line):
            continue
        name = [g for part in runs(line) for g in part]
        match = TITLE.match(normalize(text(name)))
        if match:
            found.append((match.group(1), match.group(2), match.group(3), name, None))
    return found


def read(pages, **options):
    for page in pages:
        fit_digits(page)
    logicals = stacked_titles.read(pages, **options)
    verticals = {page.number: [rule for rule in page.rules if rule.vertical and rule.y1 - rule.y0 >= stacked_titles.MIN_RULE]
                 for page in pages}
    merged = []
    for logical in logicals:
        for page, cells in explanation_bands(logical.bands).items():
            gone = {id(b) for b in cells}
            explanation, *excluded = merge(logical, cells, verticals[page])
            logical.bands = [b for b in logical.bands if id(b) not in gone] + excluded
            merged.append((logical, explanation))
    start = max((band.x0 for _, band in merged), default=0)
    for logical in logicals:
        logical.level_titles = titles(logical)
    declared = ((options.get('columns') or {}).get(HEADING) or {}).get('excluded')
    for logical, explanation in merged:
        explanation = snapped(aligned(explanation, start))
        if declared:
            explanation = replace(explanation, kind=None, excluded=declared)
        logical.bands.append(explanation)
    return logicals
