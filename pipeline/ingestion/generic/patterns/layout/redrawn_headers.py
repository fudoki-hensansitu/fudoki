import re

from ingestion.generic.observe import Page, Rule, Word
from ingestion.generic.patterns.layout import running_titles

HEADER = 40.0
NEAR = 4.0
LONG = 100.0
SIDE_GAP = 15.0
COMMA_GAP = 4.0
YEN_GAP = 6.0
TEXT_GAP = 8.0
EDGE = 30.0
PIECE_GAP = 6.0
FIGURE = re.compile(r'[0-9,△▲]+')
TITLE_AMOUNT = re.compile(r'(.*[^0-9,△▲])(△?[0-9]{1,3}(?:,[0-9]{3})+)')

LEFT = ('目', '本年度予算額', '前年度予算額', '比較', '財源内訳', '財源内訳', '財源内訳', '財源内訳')
RIGHT = ('区分', '金額', '説明')
PLACES = {LEFT: (0, 68, 135, 203, 270, 333, 395, 457, 516), RIGHT: (0, 79, 157, 518)}
REVENUE_LEFT = ('目', '本年度予算額', '前年度予算額', '比較')
REVENUE_PLACES = {REVENUE_LEFT: (0, 270, 346, 421.5, 497), RIGHT: (0, 81.6, 155.2, 504)}
SPANNING = {RIGHT: ('節', 2)}
SURE = {LEFT: 4, REVENUE_LEFT: 4, RIGHT: 3}


def frame(page: Page) -> tuple[float, float] | None:
    long = [r.y0 for r in page.rules if not r.vertical and r.x1 - r.x0 >= LONG]
    upper = [y for y in long if y < page.height * .35]
    if not upper or max(long) - min(upper) < HEADER * 2:
        return None
    return min(upper), max(long)


def verticals(page: Page) -> list[float]:
    xs: list[list[float]] = []
    for x in sorted(r.x0 for r in page.rules if r.vertical and r.y1 - r.y0 >= HEADER):
        if xs and x - xs[-1][-1] <= NEAR / 2:
            xs[-1].append(x)
        else:
            xs.append([x])
    return [sum(group) / len(group) for group in xs]


def fit(xs: list[float], places: tuple) -> tuple[int, float]:
    best = (0, 0.0)
    for x in xs:
        for place in places:
            shift = x - place
            matched = [next(y for y in xs if abs(y - shift - p) <= NEAR) - p for p in places
                       if any(abs(y - shift - p) <= NEAR for y in xs)]
            ends = all(any(abs(y - shift - p) <= NEAR for y in xs) for p in (places[0], places[-1]))
            if ends and len(matched) > best[0]:
                best = (len(matched), sum(matched) / len(matched))
    return best


def stray(xs: list[float], places: tuple, left: float) -> int:
    return sum(1 for x in xs if places[0] + NEAR < x - left < places[-1] - NEAR
               and not any(abs(x - left - p) <= NEAR for p in places))


def kind(page: Page, places: dict = PLACES) -> tuple[tuple | None, float]:
    xs = verticals(page)
    left_headings = next(h for h in places if h is not RIGHT)
    scores = {headings: fit(xs, places[headings]) for headings in (left_headings, RIGHT)}
    sure = [h for h in (left_headings, RIGHT) if scores[h][0] >= SURE[h]
            and scores[h][0] > scores[left_headings if h is RIGHT else RIGHT][0] and not stray(xs, places[h], scores[h][1])]
    if sure:
        return sure[0], scores[sure[0]][1]
    return None, max(scores.values())[1] if xs else 0.0


def sides(page: Page, x: float, top: float, bottom: float) -> list[tuple[float, float]]:
    pieces = sorted((r.y0, r.y1) for r in page.rules if r.vertical and abs(r.x0 - x) <= NEAR and r.y1 > top + HEADER)
    spans: list[list[float]] = []
    for y0, y1 in pieces:
        y0 = max(y0, top + HEADER)
        if spans and y0 - spans[-1][1] <= SIDE_GAP:
            spans[-1][1] = max(spans[-1][1], y1)
        else:
            spans.append([y0, min(y1, bottom)])
    return [(a, b) for a, b in spans if b - a > 0] or [(top + HEADER, bottom)]


def word(text: str, x0: float, x1: float, middle: float) -> Word:
    return Word(text, x0 + 2, middle - 5, x1 - 2, middle + 5)


def header(xs: list[float], headings: tuple, top: float, bottom: float) -> tuple[list[Word], list[Rule]]:
    line, half = top + HEADER, top + HEADER / 2
    spanning = SPANNING.get(headings)
    count = spanning[1] if spanning else 0
    rules = [Rule(xs[0], top, xs[-1], top), Rule(xs[0], line, xs[-1], line)]
    rules += [Rule(x, half if 0 < index < count else top, x, line) for index, x in enumerate(xs)]
    words = []
    if spanning:
        rules.append(Rule(xs[0], half, xs[count], half))
        words.append(word(spanning[0], xs[0], xs[count], top + HEADER / 4))
    for index, (heading, (x0, x1)) in enumerate(zip(headings, zip(xs, xs[1:]))):
        words.append(word(heading, x0, x1, top + HEADER * 3 / 4 if index < count else half))
    return words, rules


def join_comma_groups(words: list[Word]) -> list[Word]:
    ordered = sorted(words, key=lambda w: (w.x0, w.y0))
    joined: list[Word] = []
    for word in ordered:
        middle = (word.y0 + word.y1) / 2
        last = next((j for j in reversed(joined) if abs((j.y0 + j.y1) / 2 - middle) <= 3), None) \
            if word.text[:1] == ',' or word.text[:3].isdigit() else None
        if word.text == '円':
            last = next((j for j in reversed(joined) if abs((j.y0 + j.y1) / 2 - middle) <= 3), None)
        group = last is not None and ((word.text[:1] == ',' and last.text[-1:].isdigit())
                                      or (last.text[-1:] == ',' and last.text[-2:-1].isdigit())
                                      or (word.text == '円' and re.fullmatch(r'△?[0-9]{1,3}(,[0-9]{3})*', last.text)))
        if group and (-2 if word.text == '円' else 0) <= word.x0 - last.x1 <= (YEN_GAP if word.text == '円' else COMMA_GAP):
            joined[joined.index(last)] = Word(last.text + word.text, last.x0, min(last.y0, word.y0), word.x1, max(last.y1, word.y1))
        else:
            joined.append(word)
    return joined


def split_title_amounts(words: list[Word], titled) -> list[Word]:
    pieces: list[Word] = []
    for word in sorted(words, key=lambda w: (w.x0, w.y0)):
        middle = (word.y0 + word.y1) / 2
        last = next((p for p in reversed(pieces) if abs((p.y0 + p.y1) / 2 - middle) <= 3), None) \
            if titled(word) and FIGURE.fullmatch(word.text) else None
        if last is not None and titled(last) and FIGURE.fullmatch(last.text) and 0 <= word.x0 - last.x1 <= PIECE_GAP:
            pieces[pieces.index(last)] = Word(last.text + word.text, last.x0, min(last.y0, word.y0), word.x1, max(last.y1, word.y1))
        else:
            pieces.append(word)
    result = []
    for word in pieces:
        found = TITLE_AMOUNT.fullmatch(word.text) if titled(word) else None
        if found is None:
            result.append(word)
            continue
        cut = word.x0 + (word.x1 - word.x0) * len(found[1]) / len(word.text)
        result += [Word(found[1], word.x0, word.y0, cut, word.y1), Word(found[2], cut, word.y0, word.x1, word.y1)]
    return result


def figures_in_text(words: list[Word], x0: float, x1: float) -> list[Word]:
    ordered = sorted(words, key=lambda w: (w.x0, w.y0))
    joined: list[Word] = []
    for word in ordered:
        middle = (word.y0 + word.y1) / 2
        last = next((j for j in reversed(joined) if abs((j.y0 + j.y1) / 2 - middle) <= 3), None) \
            if x0 < word.x0 and word.x1 < x1 - EDGE and re.fullmatch(r'[0-9／/]+', word.text) else None
        if last is not None and x0 < last.x0 and 0 <= word.x0 - last.x1 <= TEXT_GAP \
                and (not last.text[-1:].isdigit() or word.text[:1] in '／/'):
            joined[joined.index(last)] = Word(last.text + word.text, last.x0, min(last.y0, word.y0), word.x1, max(last.y1, word.y1))
        else:
            joined.append(word)
    return joined


def redrawn(page: Page, headings: tuple | None, left: float, places: dict = PLACES) -> Page:
    found = frame(page)
    if found is None:
        return page
    top, bottom = found
    words = join_comma_groups(page.words)
    if headings is None:
        return Page(page.number, page.width, page.height, split_title_amounts(words, lambda w: w.y1 <= top), page.rules)
    read_xs = verticals(page)
    xs = [min(read_xs, key=lambda x: abs(x - left - place)) if any(abs(x - left - place) <= NEAR for x in read_xs)
          else left + place for place in places[headings]]
    line = top + HEADER
    inside = lambda w: xs[0] < (w.x0 + w.x1) / 2 < xs[-1] and top < (w.y0 + w.y1) / 2 and w.y1 <= line + 3
    drawn_words, drawn_rules = header(xs, headings, top, bottom)
    spans = sides(page, xs[0], top, bottom)
    body = [Rule(x, a, x, b) for a, b in spans for x in xs]
    opens = [(top if a <= line + 1 else a, b) for a, b in spans]
    words = split_title_amounts(words, lambda w: not any(a - 2 <= (w.y0 + w.y1) / 2 <= b for a, b in opens))
    rules = [r for r in page.rules if not r.vertical and not (top - 1 < r.y0 < line + 1)] + body + drawn_rules
    words = [w for w in words if not inside(w)] + drawn_words
    if headings is RIGHT:
        words = figures_in_text(words, xs[2], xs[3])
    return Page(page.number, page.width, page.height, words, rules)


def read(pages, **options):
    places = REVENUE_PLACES if (options.get('header') or {}).get('revenue_columns') else PLACES
    left_headings = next(h for h in places if h is not RIGHT)
    kinds = [kind(page, places) for page in pages]
    numbers = {page.number: index for index, page in enumerate(pages)}
    for index, page in enumerate(pages):
        headings, left = kinds[index]
        if headings is None:
            before = kinds[numbers[page.number - 1]] if page.number - 1 in numbers else (None, 0)
            after = kinds[numbers[page.number + 1]] if page.number + 1 in numbers else (None, 0)
            headings = RIGHT if before[0] is left_headings else left_headings if after[0] is RIGHT else None
            if headings is not None:
                count, left = fit(verticals(page), places[headings])
                headings = headings if count >= 2 else None
        changed = redrawn(page, headings, left, places)
        page.words, page.rules = changed.words, changed.rules
        pages[index] = page
    return running_titles.read(pages, **options)
