import re

from ingestion.generic import layout, mixed
from ingestion.generic.observe import Page, Rule, Word
from ingestion.generic.patterns.layout.drawn_header import HEADED, HEADER, LINE, LONG, NEAR, STRETCH, verticals, word

TALL = 25.0
SURE = 8
HEADINGS = ('款', '項', '目', '本年度予算額', '前年度予算額', '比較増減', '区分', '金額', '説明')
PLACES = (0, 9.6, 19.0, 87.0, 156.7, 226.4, 296.0, 357.0, 427.0, 778.7)
SPANNING = (('科目', 0, 3), ('節', 6, 8))
SETSU = 6
EXPLANATION = 8
CODE = re.compile(r'[0-9]{2}')
GLUED = re.compile(r'([△▲-]?)([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{2,})')


def fit(xs: list[float]) -> tuple[int, float, float]:
    best = (0, 0.0, 1.0)
    for x in xs:
        for right in xs:
            scale = (right - x) / PLACES[-1]
            if abs(scale - 1) > STRETCH:
                continue
            places = [p * scale for p in PLACES]
            hits = [next(y for y in xs if abs(y - x - p) <= NEAR) - p for p in places
                    if any(abs(y - x - p) <= NEAR for y in xs)]
            if (len(hits), -abs(scale - 1)) > (best[0], -abs(best[2] - 1)):
                best = (len(hits), sum(hits) / len(hits), scale)
    return best


def frame(page: Page) -> tuple[float, list[float]] | None:
    long = sorted(r.y0 for r in page.rules if not r.vertical and r.x1 - r.x0 >= LONG)
    read_xs = verticals(page)
    count, left, scale = fit(read_xs)
    if not long or count < SURE:
        return None
    xs = [min(read_xs, key=lambda x: abs(x - left - place))
          if any(abs(x - left - place) <= NEAR for x in read_xs) else left + place
          for place in (p * scale for p in PLACES)]
    top = long[0]
    band = sorted((w for w in page.words
                   if top < (w.y0 + w.y1) / 2 < top + HEADER and xs[3] < (w.x0 + w.x1) / 2 < xs[EXPLANATION]),
                  key=lambda w: (round(w.y0 / LINE), w.x0))
    if not HEADED.search(''.join(w.text for w in band).replace(' ', '')):
        top -= HEADER
    return top, xs


def drawn(page: Page) -> Page:
    found = frame(page)
    if found is None:
        return page
    top, xs = found
    line, half = top + HEADER, top + HEADER / 3
    inner = {index for _, first, end in SPANNING for index in range(first + 1, end)}
    rules = [Rule(xs[0], top, xs[-1], top), Rule(xs[0], line, xs[-1], line)]
    rules += [Rule(x, half if index in inner else top, x, line) for index, x in enumerate(xs)]
    words = []
    for heading, first, end in SPANNING:
        rules.append(Rule(xs[first], half, xs[end], half))
        words.append(word(heading, xs[first], xs[end], (top + half) / 2))
    spanned = {index for _, first, end in SPANNING for index in range(first, end)}
    for index, heading in enumerate(HEADINGS):
        words.append(word(heading, xs[index], xs[index + 1], (half + line) / 2 if index in spanned else (top + line) / 2))
    inside = lambda w: xs[0] < (w.x0 + w.x1) / 2 < xs[-1] and top - 2 < w.y0 < line - 2
    kept = [r for r in page.rules
            if not (not r.vertical and top - 1 < r.y0 < line + 1)
            and not (r.vertical and r.y0 < line - 1 and xs[0] - 1 <= r.x0 <= xs[-1] + 1)
            and not (r.vertical and xs[EXPLANATION] + NEAR < r.x0 < xs[-1] - NEAR)]
    kept += [Rule(r.x0, line, r.x1, r.y1) for r in page.rules
             if r.vertical and r.y0 < line - 1 < r.y1 and xs[0] - 1 <= r.x0 <= xs[-1] + 1
             and not xs[EXPLANATION] + NEAR < r.x0 < xs[-1] - NEAR]
    kept = [next((Rule(x, r.y0, x, r.y1) for x in xs if abs(r.x0 - x) <= NEAR / 2), r) if r.vertical else r
            for r in kept]
    foot = max((r.y1 for r in kept if r.vertical and abs(r.x0 - xs[0]) <= NEAR / 2), default=line)
    for x in xs[1:3]:
        if not any(r.vertical and abs(r.x0 - x) <= NEAR / 2 and r.y1 > line + 1 for r in kept):
            over = [w.y1 for w in page.words if w.x0 < x - 1 and w.x1 > x + 1 and w.y0 > line - 1]
            start = max(over) + 1 if over else line
            if start < foot - LINE:
                kept.append(Rule(x, start, x, foot))
    for x in xs[1:3]:
        over = sorted((w.y0, w.y1) for w in page.words if w.x0 < x - 1 and w.x1 > x + 1 and w.y0 > line - 1
                      and xs[0] < w.x0 < xs[3])
        if not over:
            continue
        cut = []
        for r in kept:
            if not (r.vertical and abs(r.x0 - x) <= NEAR / 2):
                cut.append(r)
                continue
            start = r.y0
            for y0, y1 in over:
                if y1 <= start or y0 >= r.y1:
                    continue
                if y0 - 1 > start:
                    cut.append(Rule(r.x0, start, r.x1, y0 - 1))
                start = max(start, y1 + 1)
            if start < r.y1:
                cut.append(Rule(r.x0, start, r.x1, r.y1))
        kept = cut
    joined: list[Rule] = []
    for r in sorted((r for r in kept if not r.vertical), key=lambda r: r.x0):
        at = next((i for i, j in enumerate(joined) if abs(j.y0 - r.y0) <= 2 and r.x0 <= j.x1 + NEAR), None)
        if at is None:
            joined.append(r)
        else:
            j = joined[at]
            joined[at] = Rule(j.x0, j.y0, max(j.x1, r.x1), j.y1)
    kept = [r for r in kept if r.vertical] + joined
    rows = [r for r in kept if not r.vertical]
    def reach(r: Rule) -> float:
        total = any(w.text.endswith('合計') and 0 < w.y0 - r.y0 <= 2 * LINE and xs[0] < w.x0 < xs[3] for w in page.words)
        return xs[0] if total else xs[2]
    kept = [Rule(reach(r), r.y0, r.x1, r.y1) if (
        not r.vertical and r.y0 > line + 1 and r.x1 - r.x0 >= LONG / 3 and xs[2] + 1 < r.x0 <= xs[5] + NEAR
        and not any(o is not r and abs(o.y0 - r.y0) <= 2 and o.x0 <= xs[2] + 1 and o.x1 >= r.x0 - NEAR for o in rows)
        and not any(w.x0 < r.x0 and w.x1 > reach(r) and w.y0 < r.y0 - 3 and w.y1 > r.y0 + 3 for w in page.words))
        else r for r in kept]
    body = [w for w in page.words if not inside(w)]
    body = setsu_numbers(subject_numbers(joined_names(stacked_digits(body, xs), xs), xs[2]), xs[SETSU])
    ruled = lambda w, x: any(r.vertical and abs(r.x0 - x) <= NEAR and r.y0 < (w.y0 + w.y1) / 2 < r.y1 for r in kept)
    cell = lambda w: next((x for x in xs[0:2] if not ruled(w, xs[xs.index(x) + 1])), None)
    body = [Word(w.text, x + 1, w.y0, w.x1, w.y1)
            if w.text[:1] in '(（' and xs[0] < w.x0 < xs[3] and (x := cell(w)) is not None and w.x0 > x + 1 else w
            for w in body]
    body = [Word(w.text, x + .5, w.y0, w.x1, w.y1)
            if (x := next((x for x in xs[1:3] if x - NEAR <= w.x0 < x and w.x1 > x + 2 * LINE), None)) is not None
            and w.text[:1].isdigit() else w for w in body]
    return Page(page.number, page.width, page.height, body + words, kept + rules)


def joined_names(body: list[Word], xs: list[float]) -> list[Word]:
    pieces = sorted((w for w in body if xs[0] < w.x0 < xs[3]), key=lambda w: (round((w.y0 + w.y1) / 2), w.x0))
    out = [w for w in body if not xs[0] < w.x0 < xs[3]]
    for w in pieces:
        last = out[-1] if out and xs[0] < out[-1].x0 < xs[3] else None
        line = last is not None and abs((last.y0 + last.y1) / 2 - (w.y0 + w.y1) / 2) <= 2
        first, second = (last, w) if line and w.x0 >= last.x0 else (w, last)
        if (line and -2 <= second.x0 - first.x1 <= 2.5
                and not second.text[:1].isdigit() and not first.text[-1:].isdigit()):
            out[-1] = Word(first.text + second.text, first.x0, min(w.y0, last.y0), second.x1, max(w.y1, last.y1))
        else:
            out.append(w)
    return [Word(w.text, xs[0] + 1, w.y0, w.x1, w.y1) if xs[0] < w.x0 < xs[3] and w.text.endswith('合計') else w
            for w in out]


def stacked_digits(body: list[Word], xs: list[float]) -> list[Word]:
    heights = sorted(w.y1 - w.y0 for w in body)
    line = heights[len(heights) // 2] if heights else 0
    out = []
    for w in body:
        if (line and len(w.text) == 2 and w.text.isdigit() and w.y1 - w.y0 >= 1.6 * line
                and xs[SETSU + 1] < w.x0 < xs[EXPLANATION]):
            middle = (w.y0 + w.y1) / 2
            out += [Word(w.text[0], w.x0, w.y0, w.x1, middle), Word(w.text[1], w.x0, middle, w.x1, w.y1)]
            continue
        out.append(w)
    return out


def subject_numbers(body: list[Word], rule: float) -> list[Word]:
    same_line = lambda a, b: abs((a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2) <= 3
    split = []
    for w in body:
        found = re.fullmatch(r'([0-9]{2})([^0-9].*)', w.text)
        if found and w.x0 < rule - NEAR and w.x1 > rule + 2 * LINE:
            split += [Word(found.group(1), w.x0, w.y0, rule - .5, w.y1), Word(found.group(2), rule + .5, w.y0, w.x1, w.y1)]
            continue
        split.append(w)
    body = split
    moved: dict[int, Word] = {}
    for w in body:
        if not (w.text.isdigit() and len(w.text) == 1 and w.x0 < rule and w.x1 >= rule - NEAR):
            continue
        name = next((o for o in body if o is not w and same_line(o, w) and abs(o.x0 - rule) <= NEAR
                     and re.match(r'[0-9][^0-9]', o.text)), None)
        if name is not None and id(name) not in moved:
            moved[id(w)] = Word(w.text + name.text[0], w.x0, w.y0, w.x1, w.y1)
            moved[id(name)] = Word(name.text[1:], max(name.x0, rule) + .5, name.y0, name.x1, name.y1)
            continue
        digit = next((o for o in body if o is not w and same_line(o, w) and o.text.isdigit() and len(o.text) == 1
                      and abs(o.x0 - rule) <= NEAR and id(o) not in moved
                      and any(n is not o and n is not w and same_line(n, o) and n.x0 < o.x1 < n.x1 for n in body)), None)
        if digit is not None:
            moved[id(w)] = Word(w.text + digit.text, w.x0, w.y0, w.x1, w.y1)
            moved[id(digit)] = None
    return [moved.get(id(w), w) for w in body if moved.get(id(w), w) is not None]


def setsu_numbers(body: list[Word], rule: float) -> list[Word]:
    same_line = lambda a, b: abs((a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2) <= 3
    out = []
    for w in body:
        if w.text.isdigit() and len(w.text) <= 2 and w.x0 < rule:
            amount = next((a for a in body if a is not w and same_line(a, w) and a.x0 < w.x0 < a.x1 - 1
                           and len(a.text) >= 2 and a.text[-1:].isdigit() and a.text[-1] == w.text[0]), None)
            if amount is not None:
                if len(w.text) == 1:
                    continue
                w = Word(w.text[1:], amount.x1 + .5, w.y0, w.x1, w.y1)
        out.append(w)
    body = out
    beside = lambda w: next((o for o in body if o is not w and same_line(o, w)
                             and rule - NEAR <= o.x0 <= rule + NEAR + 6 and not re.match(r'[0-9,]+$', o.text)), None)
    joined: dict[int, Word] = {}
    dropped: set[int] = set()
    for w in body:
        if not (w.text.isdigit() and w.x0 < rule and w.x1 >= rule - 2 * NEAR):
            continue
        name = beside(w)
        if name is None or id(name) in joined:
            continue
        if re.match(r'[0-9][^0-9]', name.text):
            digit = w.text[-1]
            joined[id(name)] = Word(digit + name.text, rule + .5, name.y0, name.x1, name.y1)
            if len(w.text) == 1:
                dropped.add(id(w))
            else:
                joined[id(w)] = Word(w.text[:-1], w.x0, w.y0, rule - .5, w.y1)
        elif CODE.fullmatch(w.text) and not name.text[:1].isdigit():
            joined[id(name)] = Word(w.text + name.text, rule + .5, name.y0, name.x1, name.y1)
            dropped.add(id(w))
    for w in body:
        if id(w) in joined or any(o is not w and id(o) in joined and same_line(o, w) and o.x0 >= w.x1 - 1 and o.x0 < rule
                                  for o in body):
            continue
        glued = GLUED.fullmatch(w.text) if w.x0 < rule and w.x1 >= rule - 2 * NEAR else None
        if glued and (name := beside(w)) is not None and id(name) not in joined and re.match(r'[0-9][^0-9]', name.text):
            digits = glued.group(2).replace(',', '')
            joined[id(name)] = Word(digits[-1] + name.text, rule + .5, name.y0, name.x1, name.y1)
            joined[id(w)] = Word(f'{glued.group(1)}{int(digits[:-1]):,}', w.x0, w.y0, rule - .5, w.y1)
    body = [joined.get(id(w), w) for w in body if id(w) not in dropped]
    return [Word(w.text, rule + .5, w.y0, w.x1, w.y1)
            if rule - NEAR <= w.x0 < rule and (w.x0 + w.x1) / 2 > rule + NEAR and w.text[:1].isdigit() else w
            for w in body]


def read(pages, **options):
    lefts = {}
    for index, page in enumerate(pages):
        changed = drawn(page)
        page.words, page.rules = changed.words, changed.rules
        pages[index] = page
        count, left, _ = fit(verticals(page))
        if count >= SURE:
            lefts[page.number] = left
    place = sorted(lefts.values())[len(lefts) // 2] if lefts else 0.0
    shifts = {number: place - left for number, left in lefts.items() if abs(place - left) >= 0.5}
    logicals = layout.logical_pages([mixed.moved(page, shifts.get(page.number, 0.0)) for page in pages], **options)
    for logical in logicals:
        for band in logical.bands:
            dx = shifts.get(band.page, 0.0)
            band.offset += dx
            for glyph in band.words:
                glyph.offset += dx
        for glyph in logical.outside:
            glyph.offset += shifts.get(glyph.page, 0.0)
    return logicals
