import re
from itertools import pairwise

from ingestion.generic import layout, mixed
from ingestion.generic.observe import Page, Rule, Word

HEADER = 46.5
TALL = 25.0
NEAR = 4.0
LONG = 300.0
LINE = 10.0
STRETCH = 0.015
SURE = 8

VERSION = re.compile(r'[0-9]+\. ?[0-9]+')
HEADED = re.compile(r'予算額|財源内訳|区分')
HEADINGS = ('款', '項', '目', '本年度予算額', '前年度予算額', '比較増減', '本年度の財源内訳', '区分', '金額', '説明')
PLACES = (0, 10.5, 19.8, 88.0, 157.2, 227.2, 296.8, 371.0, 432.2, 502.0, 781.2)
SPANNING = (('科目', 0, 3), ('節', 7, 9))


def verticals(page: Page) -> list[float]:
    xs: list[list[float]] = []
    for x in sorted(r.x0 for r in page.rules if r.vertical and r.y1 - r.y0 >= TALL):
        if xs and x - xs[-1][-1] <= NEAR / 2:
            xs[-1].append(x)
        else:
            xs.append([x])
    return [sum(group) / len(group) for group in xs]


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


def word(text: str, x0: float, x1: float, middle: float) -> Word:
    return Word(text, x0 + 1, middle - 4, x1 - 1, middle + 4)


ITEM = re.compile(r'([(（]?)([0-9]{1,2})([)）]?)(?=\s|$|[^0-9,.])')
LETTERED = re.compile(r'[アイウエオカキクケコサシスセソタチツテト了](?![ァ-ヶー])')
WIDE = 168.0


def stacked(words: list[Word], x0: float, x1: float) -> list[Word]:
    split = []
    for w in words:
        digits = w.text.replace(',', '')
        beside = sorted((n for n in words if w.x1 - 1 <= n.x0 <= w.x1 + 16 and w.y0 < (n.y0 + n.y1) / 2 < w.y1),
                        key=lambda n: n.y0)
        if (x0 < w.x0 < x0 + 30 and w.x1 - w.x0 <= 18 and digits.isdigit()
                and len(beside) == len(digits)
                and (len(digits) >= 2 or w.y1 - w.y0 > 1.2 * (beside[0].y1 - beside[0].y0))):
            above = max((n for n in words if abs(n.x0 - w.x0) <= 4 and n.y1 <= w.y0 + 8 and n is not w
                         and ITEM.match(n.text)), key=lambda n: n.y0, default=None)
            mark = (lambda d: f'({d})') if above is not None and above.text[:1] in '(（' else str
            split += [Word(mark(d), w.x0, n.y0, w.x0 + 12, n.y1) for d, n in zip(digits, beside)]
        else:
            split.append(w)
    words = split

    def item(w: Word):
        found = ITEM.match(w.text)
        return found if found and bool(found.group(1)) == bool(found.group(3)) and x0 < w.x0 < x0 + 30 else None
    anchors = sorted((w for w in words if item(w)), key=lambda w: w.y0)
    dropped: set[int] = set()
    added: list[Word] = []
    for end in anchors[:1]:
        last = int(item(end).group(2))
        lines = sorted((n for n in words if end.x0 + 9 <= n.x0 <= end.x0 + 24 and n.x1 - n.x0 > 16
                        and (n.y0 + n.y1) / 2 < end.y0 - 2), key=lambda n: n.y0)
        if (not lines or last - len(lines) < 1 or any(LETTERED.match(n.text) for n in lines)
                or any(x0 < w.x0 < x0 + 60 and w.y1 <= lines[0].y0 + 2 for w in words)):
            continue
        mark = (lambda n: f'({n})') if item(end).group(1) else str
        added += [Word(mark(last - len(lines) + i), end.x0, n.y0, end.x0 + 12, n.y1) for i, n in enumerate(lines)]
    for upper in anchors:
        if id(upper) in dropped:
            continue
        style = bool(item(upper).group(1))
        end = next((w for w in anchors if w.y0 > upper.y1 - 2 and (
            abs(w.x0 - upper.x0) > 4 or bool(item(w).group(1)) == style)), None)
        closed = end is not None and abs(end.x0 - upper.x0) <= 4
        bottom = end.y0 if end is not None else max(w.y1 for w in words)
        first = int(item(upper).group(2))
        lines = sorted((w for w in words if upper.x0 + 9 <= w.x0 <= upper.x0 + 24 and w.x1 - w.x0 > 16
                        and upper.y1 - 2 < (w.y0 + w.y1) / 2 < bottom + 2), key=lambda w: w.y0)
        if not lines:
            continue
        reach = max(w.x1 for w in words if abs((w.y0 + w.y1) / 2 - (upper.y0 + upper.y1) / 2) <= 3
                    and upper.x0 <= w.x0 <= upper.x0 + 24)
        items = []
        for line in lines:
            if reach < x0 + WIDE:
                items.append(line)
            reach = line.x1
        if not closed:
            lettered = next((i for i, line in enumerate(items) if LETTERED.match(line.text)), None)
            items = items[:lettered] if lettered is not None else items
            if not items:
                continue
            bottom = min(bottom, items[-1].y1 + 1) if lettered is not None else bottom
        if closed:
            last = int(item(end).group(2))
            items = next((found for found in (lines, items) if len(found) == last - first - 1), None)
            if items is None:
                continue
        dropped.update(id(w) for w in words if abs(w.x0 - upper.x0) <= 4 and w.x1 - w.x0 <= 16
                       and upper.y1 - 2 < (w.y0 + w.y1) / 2 < bottom + 2)
        mark = (lambda n: f'({n})') if style else str
        added += [Word(mark(first + 1 + i), upper.x0, w.y0, upper.x0 + 12, w.y1) for i, w in enumerate(items)]
    return [w for w in words if id(w) not in dropped] + added


KANA = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワ'


def lettered(words: list[Word], x0: float, x1: float) -> list[Word]:
    words = [Word('ア' + w.text[1:], w.x0, w.y0, w.x1, w.y1)
             if (x0 < w.x0 < x1 and w.text[:1] == '了' and len(w.text) > 1
                 and any(abs(o.x0 - w.x0) <= 3 and o.text.startswith('イ') and 0 < o.y0 - w.y0 <= 3 * LINE for o in words))
             else w for w in words]
    out = []
    for w in words:
        letter = w.text[:1]
        index = KANA.find(letter)
        if (x0 < w.x0 < x1 and index > 0 and len(w.text) > 1 and not re.match(r'[ァ-ヶー\s]', w.text[1])
                and any(abs(o.x0 - w.x0) <= 3 and o.text.startswith(KANA[index - 1]) and o.y1 <= w.y0 + 1 for o in words)):
            w = Word(f'{letter} {w.text[1:]}', w.x0, w.y0, w.x1, w.y1)
        out.append(w)
    return out


def bracketed(words: list[Word], x0: float, x1: float) -> list[Word]:
    inside = sorted((w for w in words if x0 < w.x0 < x1), key=lambda w: w.y0)
    out = [w for w in words if not x0 < w.x0 < x1]
    while inside:
        w = inside.pop(0)
        while (w.text.count('(') + w.text.count('（') > w.text.count(')') + w.text.count('）') and inside
               and inside[0].y0 - w.y1 < 4 and abs(inside[0].x0 - w.x0) <= 12):
            n = inside.pop(0)
            w = Word(w.text + n.text, min(w.x0, n.x0), w.y0, max(w.x1, n.x1), n.y1)
        out.append(w)
    return out


GLUED_FUND = re.compile(r'([0-9]{1,3}(?:,[0-9]{3})+)([0-9]{2}[^0-9,].*)')
CODED = re.compile(r'([0-9]{2})([^0-9,()（）].*)')
HALF_BRACKETED = re.compile(r'([(（]?)([0-9]{2})([)）]?)([^0-9,()（）].*)')


def setsu_lines(words: list[Word], x0: float, x1: float) -> list[Word]:
    from ingestion.generic.patterns.quirks.legal_setsu_codes import _legal, _strip
    legal: dict[int, list[str]] = {}
    for label, code in _legal().items():
        legal.setdefault(code, []).append(_strip(label))
    words = list(words)
    for i, w in enumerate(words):
        if x0 - 2 < w.x0 < x0 + 6 and re.fullmatch(r'[0-9][)）]?[^0-9,()（）].*', w.text):
            left = next((j for j, o in enumerate(words) if o.x1 <= x0 + 2 and o.x1 > x0 - 40
                         and abs((o.y0 + o.y1) / 2 - (w.y0 + w.y1) / 2) <= 3
                         and re.fullmatch(r'[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{2,3}', o.text)), None)
            if left is not None:
                o = words[left]
                digits = o.text.replace(',', '')
                words[left] = Word(f'{int(digits[:-1]):,}', o.x0, o.y0, o.x1, o.y1)
                words[i] = Word(digits[-1] + w.text, w.x0, w.y0, w.x1, w.y1)
    out = []
    for w in words:
        if x0 - 4 < w.x0 < x0 + 6 and w.text[:1] in '|｜' and len(w.text) > 1:
            w = Word(w.text[1:], w.x0, w.y0, w.x1, w.y1)
        if w.x0 < x0 - 2 < w.x1 and (glued := GLUED_FUND.fullmatch(w.text)):
            out += [Word(glued.group(1), w.x0, w.y0, x0 - 1, w.y1), Word(glued.group(2), x0 + 1, w.y0, w.x1, w.y1)]
            w = out.pop()
        half = HALF_BRACKETED.fullmatch(w.text) if x0 - 2 < w.x0 < x0 + 12 else None
        if half and bool(half.group(1)) != bool(half.group(3)):
            w = Word(f'({half.group(2)}){half.group(4)}', w.x0, w.y0, w.x1, w.y1)
        if x0 - 2 < w.x0 < x0 + 12 and w.x1 <= x1 + 2 and (coded := CODED.fullmatch(w.text)):
            name = _strip(coded.group(2))
            labels = legal.get(int(coded.group(1)), [])
            if name and labels and not any(name[:2] == label[:2] for label in labels):
                w = Word(f'({coded.group(1)}){coded.group(2)}', w.x0, w.y0, w.x1, w.y1)
        out.append(w)
    return out


def frame(page: Page) -> tuple[float, list[float]] | None:
    long = sorted(r.y0 for r in page.rules if not r.vertical and r.x1 - r.x0 >= LONG)
    read_xs = verticals(page)
    count, left, scale = fit(read_xs)
    if not long or count < SURE:
        return None
    places = [place * scale for place in PLACES]
    top = long[0]
    xs = [min(read_xs, key=lambda x: abs(x - left - place))
          if any(abs(x - left - place) <= NEAR for x in read_xs) else left + place for place in places]
    band = sorted((w for w in page.words
                   if top < (w.y0 + w.y1) / 2 < top + HEADER and xs[3] < (w.x0 + w.x1) / 2 < xs[9]),
                  key=lambda w: (round(w.y0 / LINE), w.x0))
    if not HEADED.search(''.join(w.text for w in band).replace(' ', '')):
        top -= HEADER
    return top, xs


def carried(pages: list[Page]) -> None:
    before: tuple[Page, Word] | None = None
    for page in pages:
        found = frame(page)
        if found is None:
            before = None
            continue
        top, xs = found
        foot = max((r.y1 for r in page.rules if r.vertical and abs(r.x0 - xs[0]) <= NEAR / 2), default=page.height)
        column = sorted((w for w in page.words if xs[7] - 2 < w.x0 < xs[7] + 12 and top + HEADER - 1 < w.y0
                         and w.y1 < foot + 1), key=lambda w: w.y0)
        if before is not None and column and not re.search(r'[0-9(（]', column[0].text):
            other, last = before
            other.words = [Word(w.text + column[0].text, w.x0, w.y0, w.x1, w.y1) if w is last else w
                           for w in other.words]
            page.words = [w for w in page.words if w is not column[0]]
            column = column[1:]
        before = (page, column[-1]) if column else None


def carried_subjects(pages: list[Page]) -> None:
    before: tuple[Page, Word] | None = None
    for page in pages:
        found = frame(page)
        if found is None:
            before = None
            continue
        top, xs = found
        line = top + HEADER
        first = min((r.y0 for r in page.rules if not r.vertical and r.y0 > line + NEAR
                     and r.x0 <= xs[2] + NEAR and r.x1 >= xs[3] - NEAR), default=page.height)
        column = sorted((w for w in page.words if xs[1] - 2 < w.x0 < xs[3] and line < w.y0), key=lambda w: w.y0)
        if before is not None and column and column[0].y1 < first + 1 and not re.match(r'[0-9(（]', column[0].text) \
                and not any(xs[3] < w.x0 < xs[4] and abs(w.y0 - column[0].y0) <= NEAR for w in page.words):
            other, last = before
            other.words = [Word(w.text + column[0].text, w.x0, w.y0, w.x1, w.y1) if w is last else w
                           for w in other.words]
            page.words = [w for w in page.words if w is not column[0]]
            column = column[1:]
        before = (page, column[-1]) if column else None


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
    for index, (heading, (x0, x1)) in enumerate(zip(HEADINGS, pairwise(xs))):
        words.append(word(heading, x0, x1, (half + line) / 2 if index in spanned else (top + line) / 2))
    inside = lambda w: xs[0] < (w.x0 + w.x1) / 2 < xs[-1] and top < (w.y0 + w.y1) / 2 < line
    kept_rules = [r for r in page.rules if not (not r.vertical and top - 1 < r.y0 < line + 1)
                  and not (r.vertical and r.y0 < line - 1 and xs[0] - 1 <= r.x0 <= xs[-1] + 1)]
    kept_rules += [Rule(r.x0, line, r.x1, r.y1) for r in page.rules
                   if r.vertical and r.y0 < line - 1 < r.y1 and xs[0] - 1 <= r.x0 <= xs[-1] + 1]
    kept_rules = [next((Rule(x, r.y0, x, r.y1) for x in xs if abs(r.x0 - x) <= NEAR / 2), r) if r.vertical else r
                  for r in kept_rules]
    kept_rules = [r for r in kept_rules if r.vertical or not (
        xs[2] - NEAR <= r.x0 and r.x1 <= xs[3] + NEAR
        and any(xs[2] < w.x0 < xs[3] and w.y0 + 2 < r.y0 < w.y1 - 2 for w in page.words))]
    def subject_above(r: Rule) -> bool:
        closing = max((o.y0 for o in kept_rules if not o.vertical and o.y0 < r.y0 - 2 and o.x0 <= xs[2] + 1
                       and o.x1 >= xs[2] + NEAR),
                      default=line)
        return any(xs[2] < w.x0 < xs[3] and closing < (w.y0 + w.y1) / 2 < r.y0 for w in page.words)
    kept_rules = [Rule(xs[2], r.y0, r.x1, r.y1) if (
        not r.vertical and r.y0 > line + 1 and r.x1 - r.x0 >= LONG / 3 and xs[2] + 1 < r.x0 <= xs[9]
        and (r.x0 <= xs[3] + NEAR or subject_above(r))
        and not any(not o.vertical and abs(o.y0 - r.y0) <= 2 and o.x0 <= xs[2] + 1 for o in kept_rules)
        and not any(w.x0 < r.x0 and w.x1 > xs[2] and w.y0 < r.y0 - 3 and w.y1 > r.y0 + 3 for w in page.words)) else r
        for r in kept_rules]
    joined: list[Rule] = []
    rows: list[list[Rule]] = []
    for r in sorted((r for r in kept_rules if not r.vertical), key=lambda r: r.y0):
        if rows and r.y0 - rows[-1][-1].y0 <= 1:
            rows[-1].append(r)
        else:
            rows.append([r])
    for row in rows:
        pieces: list[Rule] = []
        for r in sorted(row, key=lambda r: r.x0):
            last = pieces[-1] if pieces else None
            if (last is not None and r.y0 > line + 1
                    and not any(w.x0 < r.x0 and w.x1 > last.x1 and w.y0 < r.y0 - 1 and w.y1 > r.y0 + 1
                                for w in page.words)):
                pieces[-1] = Rule(last.x0, last.y0, max(last.x1, r.x1), last.y1)
            else:
                pieces.append(r)
        joined += pieces
    joined = [Rule(r.x0, r.y0, xs[-1], r.y1) if (
        r.y0 > line + 1 and r.x0 <= xs[2] + NEAR and abs(r.x1 - xs[9]) <= NEAR
        and not any(o is not r and abs(o.y0 - r.y0) <= 2 and o.x1 > xs[9] + NEAR for o in joined)
        and not any(w.x1 > xs[9] and w.x0 < xs[-1] and w.y0 < r.y0 - 2 and w.y1 > r.y0 + 2 for w in page.words))
        else r for r in joined]
    kept_rules = [r for r in kept_rules if r.vertical] + joined
    sides = [max(ends) for x in (xs[0], xs[-1]) if (ends := [r.y1 for r in kept_rules if r.vertical
             and r.y1 - r.y0 >= LONG / 3 and abs(r.x0 - x) <= NEAR / 2])]
    if sides:
        bottom = min(sides)
        near = lambda r: not r.vertical and abs(r.y0 - bottom) <= 4
        if not any(near(r) and r.x0 <= xs[0] + NEAR and r.x1 >= xs[-1] - NEAR for r in kept_rules):
            kept_rules = [r for r in kept_rules if not near(r)] + [Rule(xs[0], bottom, xs[-1], bottom)]
    for index in (1, 2):
        x = xs[index]
        pieces = sorted((r for r in kept_rules if r.vertical and abs(r.x0 - x) <= NEAR / 2 and r.y1 > line + 1
                         and r.y1 - r.y0 > NEAR), key=lambda r: r.y0)
        if not pieces:
            over = [w.y1 for w in page.words if w.x0 < x - 1 and w.x1 > x + 1 and w.y0 > line - 1]
            below = [h.y0 for h in kept_rules if not h.vertical and h.x0 <= x + 1 and h.x1 >= x - 1
                     and h.y0 > (max(over) if over else line - 1)]
            foot = max((r.y1 for r in kept_rules if r.vertical and abs(r.x0 - xs[0]) <= NEAR / 2), default=line)
            start = min(below) if below else (max(over) + 1 if over else None)
            if start is not None and start < foot - LINE:
                kept_rules.append(Rule(x, start, x, foot))
            continue
        end = line
        for rule in pieces:
            if rule.y0 > end + 1 and not any(w.x0 < x - 1 and w.x1 > x + 1 and end < (w.y0 + w.y1) / 2 < rule.y0
                                             for w in page.words):
                kept_rules[kept_rules.index(rule)] = rule = Rule(rule.x0, end, rule.x1, rule.y1)
            end = max(end, rule.y1)
    for index in (1, 2):
        for rule in [r for r in kept_rules if r.vertical and abs(r.x0 - xs[index]) <= NEAR / 2 and r.y0 > line + 1]:
            above = [h for h in kept_rules + [rules[1]] if not h.vertical and rule.y0 - 20 <= h.y0 <= rule.y0 - .5
                     and h.x1 > rule.x0]
            if above and not any(r.vertical and abs(r.x0 - rule.x0) <= NEAR / 2 and r.y0 < rule.y0 <= r.y1 + 1
                                 for r in kept_rules):
                closing = max(above, key=lambda h: h.y0)
                kept_rules[kept_rules.index(rule)] = Rule(rule.x0, closing.y0, rule.x1, rule.y1)
                if closing.x0 > rule.x0 and closing in kept_rules:
                    kept_rules[kept_rules.index(closing)] = Rule(rule.x0, closing.y0, closing.x1, closing.y1)
    sliver = lambda w: w.text in ('1', 'l', 'I', '|', '｜') and w.x1 - w.x0 <= 6 and any(
        abs((w.x0 + w.x1) / 2 - x) <= 3 for x in xs)
    def fund(w: Word) -> list[Word]:
        if not w.x0 < xs[6] < w.x1 - 2:
            return [w]
        if not re.search(r'[0-9]', w.text):
            return [Word(w.text, xs[6] + .5, w.y0, w.x1, w.y1)]
        if joined := re.fullmatch(r'([△▲-]?[0-9][0-9,]*)([^0-9,].*)', w.text):
            return [Word(joined[1], w.x0, w.y0, xs[6] - .5, w.y1), Word(joined[2], xs[6] + .5, w.y0, w.x1, w.y1)]
        return [w]
    body = [part for w in page.words if not inside(w) and not sliver(w) for part in fund(w)]
    for w in [w for w in body if xs[9] < w.x0 and w.x1 < xs[9] + WIDE / 2 and re.fullmatch(r'[0-9]+\.', w.text)]:
        after = [o for o in body if abs(o.y0 - w.y0) <= 2 and 0 <= o.x0 - w.x1 <= LINE and o.text.isascii()
                 and o.text.isdigit()]
        if after:
            body = [Word(w.text + after[0].text, w.x0, w.y0, after[0].x1, w.y1) if o is w else o
                    for o in body if o is not after[0]]
    for w in [w for w in body if xs[9] < w.x0 and w.x1 < xs[9] + WIDE / 2 and VERSION.fullmatch(w.text)]:
        above = [o for o in body if o is not w and abs(o.x0 - w.x0) <= NEAR and 0 < w.y0 - o.y0 <= LINE + NEAR]
        if above:
            name = max(above, key=lambda o: o.y0)
            body = [Word(o.text + w.text.replace(' ', ''), o.x0, o.y0, max(o.x1, w.x1), o.y1) if o is name else o
                    for o in body if o is not w]
    goes_on = sorted((w for w in body if xs[9] < w.x0 < xs[9] + WIDE / 2 and not ITEM.match(w.text)
                      and not LETTERED.match(w.text) and w.text[:1] not in '(（' and not re.search(r'[0-9][,.]?[0-9]', w.text)),
                     key=lambda w: w.y0)
    last_line = {}
    for w in goes_on:
        if not any(o is w for o in body):
            continue
        above = []
        for o in body:
            start, top, end = last_line.get(id(o), (o.x0, o.y0, o.x1))
            reach = start + (3 * LINE if id(o) not in last_line and ITEM.match(o.text) else NEAR)
            if o is not w and start - NEAR <= w.x0 <= reach and 0 < w.y0 - top <= LINE + NEAR and end >= xs[9] + WIDE - LINE:
                above.append((top, o))
        alone = not [o for o in body if o is not w and abs(o.y0 - w.y0) < LINE / 2 and xs[9] < o.x0 < xs[-1]]
        if above and alone:
            name = max(above, key=lambda t: t[0])[1]
            joined = Word(name.text + w.text, name.x0, name.y0, name.x1, name.y1)
            last_line[id(joined)] = (w.x0, w.y0, w.x1)
            body = [joined if o is name else o for o in body if o is not w]
    for w in [w for w in body if xs[9] < w.x0 < xs[9] + 2 * LINE and w.text.isdigit() and w.y1 - w.y0 < LINE + NEAR]:
        right = [o for o in body if 0 <= o.x0 - w.x1 <= LINE + NEAR and abs(o.y0 - w.y0) < LINE / 2 and not o.text[:1].isdigit()]
        beside = [o for o in body if w.x1 - 1 <= o.x0 <= w.x1 + 16 and w.y0 < (o.y0 + o.y1) / 2 < w.y1]
        if right and not (len(w.text) >= 2 and len(beside) == len(w.text)):
            name = min(right, key=lambda o: abs(o.y0 - w.y0))
            body = [Word(o.text, o.x0, name.y0, o.x1, name.y1) if o is w else o for o in body]
    body = setsu_lines(lettered(stacked(bracketed(body, xs[2], xs[3]), xs[9], xs[10]), xs[9], xs[10]), xs[7], xs[8])
    return Page(page.number, page.width, page.height, body + words, kept_rules + rules)


def read(pages, **options):
    lefts = {}
    for index, page in enumerate(pages):
        changed = drawn(page)
        page.words, page.rules = changed.words, changed.rules
        pages[index] = page
        count, left, _ = fit(verticals(page))
        if count >= SURE:
            lefts[page.number] = left
    carried(pages)
    carried_subjects(pages)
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
