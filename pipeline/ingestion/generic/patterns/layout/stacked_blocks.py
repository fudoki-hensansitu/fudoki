import re
from dataclasses import replace

from ingestion.generic import layout
from ingestion.generic.layout import Band, Glyph, is_amount, lines, normalize, text

FUNDING = '財源内訳'
FUNDING_REASON = ('目ごとの財源内訳の表（区分・金額）は取り込まない。財源の種類と額で、科目の金額ではない。'
                  '歳出の目の和は本年度予算額で確かめる。')
FIGURE_REASON = '説明の中の見込みの数（被保険者数・件数・1件当たりの額など）。予算の金額ではない。'
COUNTERS = r'(?:人|件|円|世帯|世带|世帶|校|園|か所|箇所|戸|台|回|部|本|日|食|枚|冊|名|団体|時間|㎡|%|％)'
FIGURE = re.compile(r'[0-9][0-9,.]*(?:' + COUNTERS + r'|現在)$')
COUNTED = re.compile(r'^[0-9][0-9,]*' + COUNTERS + '?$')
TITLE_REASON = '会計の歳出・歳入の初めの頁の題（3 歳出、2 歳入）の番号。金額ではない。'
TITLE = re.compile(r'^[0-9]+[歳歲][出入]$')
CIRCLE_REASON = '説明の行末の丸数字は節の番号（⑫など）。金額ではない。'
FRAME_DRIFT = 3.0
SETSU_OFFSET = 600
CIRCLE = 50
UNCODED = 12
SETSU_NAME = 20
NUMBERED = re.compile(r'^([(（][0-9０-９]+[)）])\s*')
NUMBER_WIDTH = 5
NAME_GAP = 0
CELL = 40
JOIN = 8
CIRCLED = re.compile(r'[\u2460-\u2473\u3251-\u325f]+$')
UNIT = '千円'
LONG_VOWEL = re.compile(r'(?<=[ァ-ヶ])一')
DIGITS = re.compile(r'^[△▲]?[0-9,]*[0-9][0-9,]*$')
CODE = re.compile(r'^([0-9]+)(\D.*)$')


def marker(line: list[Glyph]) -> str | None:
    shown = normalize(text(line))
    if '本年度' in shown and '前年度' in shown:
        return 'subject'
    if shown.startswith('財源') and ('訳' in shown or shown.endswith('節')):
        return 'head'
    if shown.startswith('区分金額'):
        return 'table'
    if shown.startswith('節金額説明') or shown.startswith('節金額說明'):
        return 'revenue'
    if shown in ('説明', '說明'):
        return 'explanation'
    return None


def shifted(glyph: Glyph, offset: float) -> Glyph:
    return Glyph(glyph.text, glyph.x0 + offset, glyph.y0, glyph.x1 + offset, glyph.y1, glyph.page, glyph.offset + offset)


def circled_apart(glyph: Glyph) -> list[Glyph]:
    found = CIRCLED.search(glyph.text)
    if not found or not found.start():
        return [glyph]
    cut = glyph.x0 + (glyph.x1 - glyph.x0) * found.start() / len(glyph.text)
    return [Glyph(glyph.text[:found.start()], glyph.x0, glyph.y0, cut, glyph.y1, glyph.page, glyph.offset),
            Glyph(found.group(), cut, glyph.y0, glyph.x1, glyph.y1, glyph.page, glyph.offset)]


def opened(line: list[Glyph]) -> list[Glyph]:
    result: list[Glyph] = []
    for glyph in sorted(line, key=lambda g: g.x0):
        if result and normalize(result[-1].text) in ('(', '（') and glyph.x0 - result[-1].x1 <= JOIN:
            result[-1] = Glyph(result[-1].text + glyph.text, result[-1].x0, glyph.y0, glyph.x1, glyph.y1, glyph.page,
                               glyph.offset)
            continue
        result.append(glyph)
    result = [part for glyph in result for part in numbered_apart(glyph)]
    for index, glyph in enumerate(result[:-1]):
        name = result[index + 1]
        if NUMBERED.fullmatch(normalize(glyph.text)) and name.x0 - glyph.x1 <= 15:
            start = glyph.x1 + NAME_GAP
            result[index + 1] = Glyph(name.text, start, name.y0, start + name.x1 - name.x0, name.y1, name.page, name.offset)
    return result


def numbered_apart(glyph: Glyph) -> list[Glyph]:
    found = NUMBERED.match(glyph.text)
    if not found or found.end() == len(glyph.text):
        return [glyph]
    end = glyph.x0 + NUMBER_WIDTH * len(found.group(1))
    return [Glyph(found.group(1), glyph.x0, glyph.y0, end, glyph.y1, glyph.page, glyph.offset),
            Glyph(glyph.text[found.end():], end + NAME_GAP, glyph.y0, max(glyph.x1, end + NAME_GAP + 1), glyph.y1,
                  glyph.page, glyph.offset)]


def priced_apart(glyph: Glyph, edge: float) -> list[Glyph]:
    found = re.match(r'([△▲]?[0-9][0-9,]*)(?=[^0-9,])', glyph.text)
    if not found or not glyph.x0 < edge < glyph.x1:
        return [glyph]
    return [Glyph(found.group(1), glyph.x0, glyph.y0, edge - 1, glyph.y1, glyph.page, glyph.offset),
            Glyph(glyph.text[found.end():], edge + 1, glyph.y0, glyph.x1, glyph.y1, glyph.page, glyph.offset)]


def counted(glyph: Glyph, after: Glyph) -> bool:
    shown = normalize(glyph.text)
    if re.search(r'[0-9][0-9,]*' + COUNTERS + '$', shown):
        return True
    if not COUNTED.match(shown) or not any(c.isdigit() for c in shown):
        return False
    return not shown[-1].isdigit() or re.match(COUNTERS, normalize(after.text)) is not None


def merged(line: list[Glyph], gap: float = JOIN) -> list[Glyph]:
    result: list[Glyph] = []
    for glyph in sorted(line, key=lambda g: g.x0):
        previous = result[-1] if result else None
        if previous and glyph.x0 - previous.x1 <= gap and DIGITS.match(normalize(previous.text)) \
                and DIGITS.match(normalize(glyph.text)):
            joined = normalize(previous.text + glyph.text)
            if not is_amount(joined) or ',' not in joined:
                sign, digits = joined[:1] if joined[0] in '△▲' else '', joined.lstrip('△▲').replace(',', '')
                joined = sign + f'{int(digits):,}' if digits.isdigit() and not digits.startswith('0') else joined
            if is_amount(joined):
                result[-1] = Glyph(joined, previous.x0, min(previous.y0, glyph.y0), glyph.x1, max(previous.y1, glyph.y1),
                                   glyph.page, glyph.offset)
                continue
        result.append(glyph)
    return result


def subject_lines(words: list[Glyph], edge: float) -> list[Glyph]:
    found = lines(words)
    priced = [line for line in found if any(g.x0 >= edge for g in line)]
    if not priced:
        return words
    parts: dict[int, list[list[Glyph]]] = {id(line): [] for line in priced}
    for line in found:
        if line in priced:
            continue
        middle = (line[0].y0 + line[0].y1) / 2
        nearest = min(priced, key=lambda p: abs((p[0].y0 + p[0].y1) / 2 - middle))
        parts[id(nearest)].append(line)
    result = []
    for line in priced:
        labels = sorted((g for g in line if g.x0 < edge), key=lambda g: g.x0)
        result += [g for g in line if g.x0 >= edge]
        if not labels and not parts[id(line)]:
            continue
        middle = (line[0].y0 + line[0].y1) / 2
        code = []
        if labels and CODE.match(normalize(labels[0].text)):
            first = labels.pop(0)
            size = len(CODE.match(normalize(first.text)).group(1))
            width = (first.x1 - first.x0) / len(first.text)
            cut = first.x0 + size * width
            code = [Glyph(first.text[:size], first.x0, first.y0, cut, first.y1, first.page, first.offset)]
            labels.insert(0, Glyph(first.text[size:], cut, first.y0, first.x1, first.y1, first.page, first.offset))
        elif labels and normalize(labels[0].text).isdigit():
            code = [labels.pop(0)]
        above = [g for part in parts[id(line)] if (part[0].y0 + part[0].y1) / 2 < middle for g in sorted(part, key=lambda g: g.x0)]
        below = [g for part in parts[id(line)] if (part[0].y0 + part[0].y1) / 2 > middle for g in sorted(part, key=lambda g: g.x0)]
        name = above + labels + below
        if not code and not name:
            continue
        top, bottom = (code or name)[0].y0, (code or name)[0].y1
        result += code
        if name:
            start = code[0].x1 + 5 if code else min(g.x0 for g in name) - UNCODED
            result.append(Glyph(''.join(g.text for g in name), start, top,
                                min(start + sum(g.x1 - g.x0 for g in name), edge - 1), bottom, name[0].page, name[0].offset))
    return result


def setsu_line(names: list[Glyph], left: float) -> list[Glyph]:
    first = names[0]
    found = CODE.match(normalize(first.text))
    if found and len(found.group(1)) < len(first.text):
        width = (first.x1 - first.x0) / len(first.text)
        code, rest = first.text[:len(found.group(1))], [Glyph(first.text[len(found.group(1)):], first.x0, first.y0,
                                                              first.x1, first.y1, first.page, first.offset)]
    elif normalize(first.text).isdigit():
        width, code, rest = (first.x1 - first.x0) / len(first.text), first.text, []
    else:
        width, code, rest = 0, '', [first]
    rest += names[1:]
    top, bottom = min(g.y0 for g in names), max(g.y1 for g in names)
    result = [Glyph(code, first.x0, top, first.x0 + width * len(code), bottom, first.page, first.offset)] if code else []
    if rest:
        start = left + SETSU_NAME
        result.append(Glyph(''.join(g.text for g in rest), start, top, start + sum(g.x1 - g.x0 for g in rest), bottom,
                            first.page, first.offset))
    return result


def edges(bands: list[Band], revenue: bool = False) -> tuple[float, float, float] | None:
    def right(word: str) -> float | None:
        found = [b.x1 for b in bands if b.header and normalize(b.header[-1]) == word]
        return max(found) if found else None
    subject = [b.x1 for b in bands if b.header and set(normalize(b.header[-1])) <= set('款項目')]
    current, previous = right('本年度'), right('前年度')
    if subject and current is not None and previous is not None:
        if revenue and current - max(subject) > 2 * (previous - current):
            return None
        return max(subject), current, previous
    ordered = sorted(bands, key=lambda b: b.x0)
    if len(ordered) >= 4 and len({b.header for b in ordered}) == 1:
        priced = [b for b in ordered if any(',' in w.text and DIGITS.match(normalize(w.text)) for w in b.words)]
        if revenue and len(priced) >= 3:
            return priced[0].x0, priced[1].x0, priced[2].x0
        return ordered[-3].x0, ordered[-2].x0, ordered[-1].x0
    return None


def rows_of(bands: list[Band], x0: float, x1: float) -> list[float]:
    middle = (x0 + x1) / 2
    covering = [b for b in bands if b.x0 <= middle <= b.x1]
    return sorted(max(covering, key=lambda b: b.x1 - b.x0).rows) if covering else []


def apart(logicals: list[layout.Logical]) -> list[layout.Logical]:
    result = []
    for logical in logicals:
        for number in logical.pages:
            bands = [b for b in logical.bands if b.page == number]
            for band in bands:
                offset = band.offset
                band.x0 -= offset; band.x1 -= offset; band.offset = 0.0
                band.spans = [(a - offset, b - offset, t) for a, b, t in band.spans]
                for word in band.words:
                    word.x0 -= offset; word.x1 -= offset; word.offset = 0.0
            result.append(replace(logical, pages=[number], bands=bands,
                                  outside=[g for g in logical.outside if g.page == number],
                                  foot={k: v for k, v in logical.foot.items() if k == number}))
    return result


def read(pages, **options):
    logicals = apart(layout.logical_pages(pages, **options))
    known: tuple[float, float, float] | None = None
    declined = ((options.get('columns') or {}).get('説明') or {}).get('excluded')
    known_left = 0.0
    first_left: float | None = None
    for logical in logicals:
        if not logical.bands:
            continue
        found_edges = edges(logical.bands, bool(declined))
        frame_left = min(b.x0 for b in logical.bands)
        if found_edges is None and known is not None and declined and abs(frame_left - known_left) >= FRAME_DRIFT:
            found_edges = tuple(edge + frame_left - known_left for edge in known)
        if found_edges is not None:
            known, known_left = found_edges, frame_left
        if known is None:
            continue
        name_edge, current_edge, previous_edge = known
        bands = logical.bands
        top = min((b.top if b.top is not None else b.body_top) for b in bands)
        bottom = max(b.body_bottom for b in bands)
        left = min(b.x0 for b in bands)
        right = max(b.x1 for b in bands)
        first_left = left if first_left is None else first_left
        drift = left - first_left if abs(left - first_left) >= FRAME_DRIFT else 0.0
        inside = [g for g in logical.outside if top - 1 <= g.y0 and g.y1 <= bottom + 1 and left - 1 <= g.x0 <= right]
        taken = {id(g) for g in inside}
        logical.outside = [g for g in logical.outside if id(g) not in taken]
        words = [w for b in bands for w in b.words] + inside
        page = bands[0].page
        found = lines(words)
        marks = [marker(line) for line in found]
        first = next((m for m in marks if m), None)
        state = 'subject' if first in ('head', 'revenue') else 'explanation'
        if declined:
            def priced(line, low, high):
                return any(low <= (g.x0 + g.x1) / 2 < high and DIGITS.match(normalize(g.text))
                           and not normalize(g.text).endswith(',') for g in line)
            opening = next((line for line, mark in zip(found, marks) if mark or priced(line, name_edge, current_edge)), None)
            if opening is not None and not marker(opening):
                worded = any(current_edge <= (g.x0 + g.x1) / 2 < previous_edge and not DIGITS.match(normalize(g.text))
                             for g in opening)
                state = 'subject' if priced(opening, current_edge, previous_edge) or (
                    not worded and priced(opening, previous_edge, 2 * previous_edge - current_edge + CELL / 2)) else 'revenue'
            elif first == 'subject' or first is None:
                state = 'revenue'
        parts: dict[str, list[Glyph]] = {'subject': [], 'table': [], 'explanation': [], 'revenue': []}
        funding: list[list[Glyph]] = []
        for line, mark in zip(found, marks):
            if mark:
                state = mark
                continue
            kept = [g for g in line if normalize(g.text) != UNIT]
            if not kept or state == 'head':
                continue
            if state == 'table':
                funding.append([g for g in kept if (g.x0 + g.x1) / 2 < current_edge])
                kept = [g for g in kept if (g.x0 + g.x1) / 2 >= current_edge]
            if state == 'revenue':
                kept = sorted((part for g in kept for part in priced_apart(g, current_edge)), key=lambda g: g.x0)
                taken = [g for g in kept if (g.x0 + g.x1) / 2 < current_edge]
                kept = [g for g in kept if (g.x0 + g.x1) / 2 >= current_edge]
                while (taken and kept and DIGITS.match(normalize(taken[-1].text)) and re.fullmatch(r'[0-9,]+', normalize(kept[0].text))
                       and kept[0].x0 - taken[-1].x1 <= JOIN and kept[0].x0 < current_edge + JOIN):
                    taken.append(kept.pop(0))
                parts['revenue'].append(taken)
                if kept:
                    parts['explanation'].append(kept)
                continue
            parts[state].append(kept)
        for g in subject_lines([g for line in parts['revenue'] for g in line], name_edge):
            if g.x0 < name_edge:
                g = Glyph(g.text, g.x0, g.y0, min(g.x1, g.x0 + SETSU_NAME), g.y1, g.page, g.offset)
            parts['table'].append([shifted(g, right - current_edge if g.x0 >= name_edge else current_edge - left)])
        circle = previous_edge + CIRCLE
        subject_words = []
        for line in parts['subject']:
            labels = [g for g in line if (g.x0 + g.x1) / 2 < name_edge]
            amounts = [g for g in line if (g.x0 + g.x1) / 2 >= name_edge]
            for low, high in ((name_edge, current_edge), (current_edge, previous_edge), (previous_edge, right + 1)):
                labels += merged([g for g in amounts if low <= (g.x0 + g.x1) / 2 < high], CELL)
            subject_words += labels
        subject_words = subject_lines(subject_words, name_edge)
        setsu_names, setsu_amounts = [], []
        for line in lines([g for line in parts['table'] for g in line], tolerance=4):
            names = sorted((g for g in line if (g.x0 + g.x1) / 2 < previous_edge), key=lambda g: g.x0)
            if names:
                setsu_names += [shifted(g, SETSU_OFFSET) for g in setsu_line(names, current_edge)]
            setsu_amounts += [shifted(g, SETSU_OFFSET)
                              for g in merged([g for g in line if (g.x0 + g.x1) / 2 >= previous_edge], CELL)]
        explanation, circles, figures, declined_lines = [], [], [], []
        for line in parts['explanation']:
            line = [part for g in line for part in circled_apart(g)]
            line = opened([replace(g, text=LONG_VOWEL.sub('ー', g.text)) for g in line])
            if declined:
                declined_lines.append(line)
                continue
            body = [g for g in line if g.x0 < circle]
            if body and FIGURE.search(normalize(text(body))) and not is_amount(normalize(body[-1].text)):
                figures.append(body)
                circles += [g for g in line if g.x0 >= circle]
                continue
            figures += [[g] for g, after in zip(body[:-1], body[1:]) if counted(g, after)]
            circles += [g for g in line if g.x0 >= circle]
            explanation += [shifted(g, 2 * SETSU_OFFSET - drift) for g in merged([g for g in line if g.x0 < circle])]
        template = bands[0]

        def band(x0, x1, header, kind, words, offset, spans=None, axis=None):
            return replace(template, x0=x0 + offset, x1=x1 + offset, header=header, kind=kind, words=words,
                           offset=offset, rows=rows_of(bands, x0, x1), body_top=min(b.body_top for b in bands),
                           body_bottom=bottom, spans=spans or [(x0 + offset, x1 + offset, header[-1])],
                           left_rules=[], unit_mark=None, axis_header=axis, ignored=False, inline=False,
                           inline_free=False, excluded=None, stripped_codes=False, staircase=False)

        built = [band(left, name_edge, ('款項目',), 'label', subject_words, 0),
                 band(name_edge, current_edge, ('本年度予算額',), 'amount',
                      [g for g in subject_words if name_edge <= (g.x0 + g.x1) / 2 < current_edge], 0),
                 band(current_edge, previous_edge, ('前年度予算額',), 'amount',
                      [g for g in subject_words if current_edge <= (g.x0 + g.x1) / 2 < previous_edge], 0),
                 band(previous_edge, right, ('比較',), 'amount',
                      [g for g in subject_words if (g.x0 + g.x1) / 2 >= previous_edge], 0)]
        built[0].words = [g for g in subject_words if (g.x0 + g.x1) / 2 < name_edge]
        setsu = (current_edge + SETSU_OFFSET, right + SETSU_OFFSET, '節')
        built += [band(current_edge, previous_edge, ('節', '区分'), 'label', setsu_names, SETSU_OFFSET,
                       spans=[setsu, (current_edge + SETSU_OFFSET, previous_edge + SETSU_OFFSET, '区分')], axis='節'),
                  band(previous_edge, right, ('節', '金額'), 'amount', setsu_amounts, SETSU_OFFSET,
                       spans=[setsu, (previous_edge + SETSU_OFFSET, right + SETSU_OFFSET, '金額')]),
                  band(left, circle, ('説明',), 'label', explanation, 2 * SETSU_OFFSET - drift)]
        for kind, reason, groups in ((FUNDING, FUNDING_REASON, [g for g in funding if g]),
                                     ('本文', FIGURE_REASON, figures),
                                     ('本文', CIRCLE_REASON, [[g] for g in circles if any(c.isdigit() for c in normalize(g.text))]),
                                     *([(declined['kind'], declined['reason'], [g for g in declined_lines if g])] if declined else [])):
            for group in groups:
                box = [min(g.x0 for g in group), min(g.y0 for g in group), max(g.x1 for g in group), max(g.y1 for g in group)]
                excluded = band(right, right + 10, ('節番号' if kind == '本文' else FUNDING,), None, [], 3 * SETSU_OFFSET)
                excluded.excluded = {'kind': kind, 'reason': reason, 'page': page,
                                     'bbox': [box[0] - 1, box[1] - 1, box[2] + 1, box[3] + 1]}
                built.append(excluded)
        if any(TITLE.match(normalize(cell)) for b in bands for cell in b.header):
            title = band(right, right + 10, ('題',), None, [], 3 * SETSU_OFFSET)
            title.excluded = {'kind': '本文', 'reason': TITLE_REASON, 'page': page,
                              'bbox': [left, top - 30, right, min(b.body_top for b in bands)]}
            built.append(title)
        logical.bands = built
        logical.unit = logical.unit or UNIT
    return logicals
