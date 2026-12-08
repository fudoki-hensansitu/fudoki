import dataclasses
import re

from ingestion.generic.observe import Page, Rule, Word
from ingestion.generic.patterns import document_quirk
from ingestion.generic.patterns.layout import facing_pages
from ingestion.generic.patterns.layout.redrawn_headers import frame, join_comma_groups, sides, verticals, word

LEFT = (0, .0415, .083, .1245, .288, .4305, .5725, .7155, .858, 1)
REVENUE_LEFT = (0, .041, .082, .123, .449, .6335, .817, 1)
RIGHT = (0, .1635, .306, 1)
LEFTS = (LEFT, REVENUE_LEFT)
CELLS = {LEFT: (('款', 0, 1, ()), ('項', 1, 2, ()), ('目', 2, 3, ()), ('科目', 3, 4, ()), ('本年度', 4, 5, ()), ('前年度', 5, 6, ()), ('比較', 6, 7, ()),
                ('本年度の財源内訳', 7, 9, ('特定財源', '一般財源'))),
         REVENUE_LEFT: (('款', 0, 1, ()), ('項', 1, 2, ()), ('目', 2, 3, ()), ('科目', 3, 4, ()), ('本年度', 4, 5, ()),
                        ('前年度', 5, 6, ()), ('比較', 6, 7, ())),
         RIGHT: (('節', 0, 2, ('区分', '金額')), ('説明', 2, 3, ()))}
SURE = {LEFT: 7, REVENUE_LEFT: 6, RIGHT: 4}
HEADER, HEADER_LEAST, HEADER_MOST = .083, .03, .1
NEAR = 4.0
THIN, THIN_REACH = 2.0, 2.5
PAIR, DIGIT = 8.0, 5.0
REVISION, BOX_MARGIN = '補正経過', 3.0
BRACKET_GAP = 8.0
SHIFT_LEAST, SHIFT_MOST = 1.0, 12.0
OPENING, CLOSING = ('(', '(△', '（', '（△'), (')', '）')
DASH = re.compile(r'[-‐―—ー－_]+')
FIGURE = re.compile(r'△?[0-9]{1,3}(,[0-9]{3})*')


def fit(xs: list[float], places: tuple) -> tuple[int, float, float]:
    best = (0, 0.0, 0.0)
    for index, left in enumerate(xs):
        for right in xs[index + 1:]:
            width = right - left
            if width < 200:
                continue
            matched = sum(1 for p in places if any(abs(x - left - p * width) <= NEAR for x in xs))
            if matched > best[0]:
                best = (matched, left, width)
    return best


def kind(page: Page) -> tuple[tuple | None, float, float]:
    xs = verticals(page)
    scores = {places: fit(xs, places) for places in (*LEFTS, RIGHT)}
    share = {p: scores[p][0] / len(p) for p in scores}
    sure = [p for p in scores if scores[p][0] >= SURE[p] and all(share[p] > share[q] for q in scores if q is not p)]
    if sure:
        return sure[0], scores[sure[0]][1], scores[sure[0]][2]
    return None, 0.0, 0.0


KANJI_NAME = re.compile(r'[\u4e01-\u9fff]{2}')


def rule_pieces(words: list[Word], xs: list[float], top: float, bottom: float) -> list[Word]:
    codes = xs[3] if len(xs) != len(RIGHT) else xs[0]
    def reach(w: Word) -> float:
        return THIN_REACH if w.x1 - w.x0 <= THIN else .5
    return [w for w in words if not (len(w.text) <= 2 and not set(w.text) & set('()（）△') and not KANJI_NAME.fullmatch(w.text)
                                     and top < (w.y0 + w.y1) / 2 < bottom
                                     and any(w.x0 - reach(w) <= x <= w.x1 + reach(w) and not (
                                         ((w.x0 + w.x1) / 2 < codes or (re.fullmatch(r'[1-9][0-9]', w.text) and w.x1 - w.x0 >= PAIR)
                                          or (re.fullmatch(r'[2-9]', w.text) and w.x1 - w.x0 >= DIGIT))
                                         and abs((w.x0 + w.x1) / 2 - x) > max(3., (w.x1 - w.x0) / 4))
                                             for x in xs))]


def join_brackets(words: list[Word]) -> list[Word]:
    ordered = sorted(words, key=lambda w: (w.x0, w.y0))
    joined: list[Word] = []
    for word in ordered:
        middle = (word.y0 + word.y1) / 2
        last = next((j for j in reversed(joined) if abs((j.y0 + j.y1) / 2 - middle) <= 3), None)
        if last is not None and 0 <= word.x0 - last.x1 <= BRACKET_GAP and (
                (last.text in OPENING and FIGURE.fullmatch(word.text))
                or (word.text in CLOSING and re.fullmatch(r'[(（]△?[0-9,]+', last.text))):
            joined[joined.index(last)] = Word(last.text + word.text, last.x0, min(last.y0, word.y0), word.x1, max(last.y1, word.y1))
        else:
            joined.append(word)
    return joined


def revision_boxes(words: list[Word], xs: list[float], line: float) -> list[Rule]:
    boxes = []
    for w in words:
        if w.text != REVISION or w.y0 < line:
            continue
        middle = (w.x0 + w.x1) / 2
        column = next(((a, b) for a, b in zip(xs, xs[1:]) if a < middle < b), None)
        if column is not None:
            boxes += [Rule(column[0], w.y0 - BOX_MARGIN, column[1], w.y0 - BOX_MARGIN),
                      Rule(column[0], w.y1 + BOX_MARGIN, column[1], w.y1 + BOX_MARGIN)]
    return boxes


def join_wrapped_names(words: list[Word], xs: list[float], rules: list[Rule], line: float) -> list[Word]:
    name = lambda w: xs[3] < (w.x0 + w.x1) / 2 < xs[4] and (w.y0 + w.y1) / 2 > line
    coded = lambda w: any(xs[0] < (c.x0 + c.x1) / 2 < xs[3] and c.y0 < (w.y0 + w.y1) / 2 < c.y1 for c in words)
    ruled = lambda a, b: any(not r.vertical and r.x0 < xs[4] and r.x1 > xs[3] and a < r.y0 < b for r in rules)
    joined: dict[int, Word] = {}
    last = None
    for index, w in sorted(((i, w) for i, w in enumerate(words) if name(w)), key=lambda p: (p[1].y0, p[1].x0)):
        height = w.y1 - w.y0
        beside = (abs((w.y0 + w.y1) / 2 - (last[1].y0 + last[1].y1) / 2) <= height / 2
                  and last[1].x0 < w.x0 and w.x0 - last[1].x1 <= height) if last is not None else False
        if last is not None and not coded(w) and (-height / 2 < w.y0 - last[1].y1 < height / 2 or beside) \
                and not ruled((last[1].y0 + last[1].y1) / 2, (w.y0 + w.y1) / 2):
            first = joined[last[0]]
            joined[last[0]] = Word(first.text + w.text, first.x0, first.y0, max(first.x1, w.x1), first.y1)
            joined[index] = None
            last = (last[0], w)
            continue
        joined[index] = w
        last = (index, w)
    return [joined.get(i, w) for i, w in enumerate(words) if joined.get(i, w) is not None]


def header(xs: list[float], places: tuple, top: float, line: float) -> tuple[list[Word], list[Rule]]:
    half = (top + line) / 2
    rules = [Rule(xs[0], top, xs[-1], top), Rule(xs[0], line, xs[-1], line)]
    words = []
    inner = {index for _, first, last, under in CELLS[places] if under for index in range(first + 1, last)}
    for index, x in enumerate(xs):
        spans = [first < index < last for _, first, last, _ in CELLS[places]]
        if index in inner:
            rules.append(Rule(x, half, x, line))
        elif not any(spans):
            rules.append(Rule(x, top, x, line))
    for heading, first, last, under in CELLS[places]:
        if under:
            rules.append(Rule(xs[first], half, xs[last], half))
            words.append(word(heading, xs[first], xs[last], (top + half) / 2))
            words += [word(text, xs[first + i], xs[first + i + 1], (half + line) / 2) for i, text in enumerate(under)]
        else:
            words.append(word(heading, xs[first], xs[last], half))
    return words, rules


def redrawn(page: Page, places: tuple | None, left: float, width: float) -> Page:
    found = frame(page)
    if found is None or places is None:
        return page
    top, bottom = found
    read_xs = verticals(page)
    xs = [min(read_xs, key=lambda x: abs(x - left - p * width)) if any(abs(x - left - p * width) <= NEAR for x in read_xs)
          else left + p * width for p in places]
    across = [r.y0 for r in page.rules if not r.vertical and r.x1 - r.x0 >= .6 * width
              and top + HEADER_LEAST * width < r.y0 < top + HEADER_MOST * width]
    line = min(across) if across else top + HEADER * width
    inside = lambda w: xs[0] < (w.x0 + w.x1) / 2 < xs[-1] and top < (w.y0 + w.y1) / 2 < line
    drawn_words, drawn_rules = header(xs, places, top, line)
    spans = sides(page, xs[0], top, bottom)[:1]
    body = [Rule(x, max(a, line), x, b) for a, b in spans for x in xs]
    under = spans[0][1]
    rules = [r for r in page.rules if not r.vertical and not (top - 1 < r.y0 < line + 1) and r.y0 < under + 1] + body + drawn_rules
    words = join_brackets(rule_pieces(join_comma_groups(page.words), xs, line, bottom))
    words = [w for w in words if not inside(w) and (w.y0 + w.y1) / 2 < under + 1] + drawn_words
    boxes = revision_boxes(words, xs, line)
    words = [w for w in words if not (DASH.fullmatch(w.text) and any(
        b.x0 <= (w.x0 + w.x1) / 2 <= b.x1 and w.y0 - 1 <= b.y0 <= w.y1 + 1 for b in boxes))]
    rules += boxes
    if places is not RIGHT:
        words = join_wrapped_names(words, xs, rules, line)
    return Page(page.number, page.width, page.height, words, rules)


def read(pages, **options):
    kinds = [kind(page) for page in pages]
    lefts = (REVENUE_LEFT,) if any(k[0] is REVENUE_LEFT for k in kinds) else (LEFT,)
    numbers = {page.number: index for index, page in enumerate(pages)}
    shifted = document_quirk('shifted_right_pages') is not None
    for index, page in enumerate(pages):
        places, left, width = kinds[index]
        if places is None:
            before = kinds[numbers[page.number - 1]][0] if page.number - 1 in numbers else None
            after = kinds[numbers[page.number + 1]][0] if page.number + 1 in numbers else None
            xs = verticals(page)
            places = (RIGHT if before in LEFTS else lefts[0] if after is RIGHT
                      else None)
            if places is not None:
                count, left, width = fit(xs, places)
                places = places if count >= 2 else None
        changed = redrawn(page, places, left, width)
        page.words, page.rules = changed.words, changed.rules
        kinds[index] = (places, left, width)
        before = numbers.get(page.number - 1)
        if places is RIGHT and before is not None and kinds[before][0] is REVENUE_LEFT and shifted:
            tops = frame(pages[before]), frame(page)
            shift = tops[0][0] - tops[1][0] if None not in tops else 0.0
            if SHIFT_LEAST <= abs(shift) <= SHIFT_MOST:
                page.words = [dataclasses.replace(w, y0=w.y0 + shift, y1=w.y1 + shift) for w in page.words]
                page.rules = [Rule(r.x0, r.y0 + shift, r.x1, r.y1 + shift) for r in page.rules]
        pages[index] = page
    return facing_pages.read(pages, **options)
