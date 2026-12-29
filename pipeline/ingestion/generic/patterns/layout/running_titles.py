import re

from dataclasses import dataclass, replace

from ingestion.generic import layout
from ingestion.generic.layout import Glyph, is_amount, lines, normalize, runs, text
from ingestion.generic.observe import Rule, Word
from ingestion.generic.patterns import document_quirk
from ingestion.generic.patterns.layout import stacked_titles

STACKED_SHIFT = 6
FULL_REACH = 3
SKEWED_STEP = 2.0
SKEWED_REACH = 2

PREFIXED = re.compile(r'^(?:[(（](款|項)[)）]|(款|項)(?=[0-9]))([0-9]+)[.．]?([^\d.．].*)$')
SUFFIXED = re.compile(r'^第?([0-9]+)(款|項)(\D.*)$')
ABOLISHED_TITLE = re.compile(r'^[(（]([^()（）]+)[)）]\s*廃(款|項|目)$')
PAREN_LEVEL_TITLE = re.compile(r'^[(（](款|項)[)）]\s*([(（][^()（）]+[)）])$')
ABOLISHED_MARK = re.compile(r'^廃[款項目]$')
PAREN_NAME = re.compile(r'^[(（][^()（）]+[)）]$')
PAGE_INDEX = re.compile(r'^款[0-9]+項[0-9]+目[0-9]*$')


UNIT_TOUCHING = re.compile(r'^([△▲]?[0-9]{1,3}(?:,[0-9]{3})*)千円$')
UNIT = '千円'
GLUED_YEN = re.compile(r'^(.*[^0-9０-９,，△▲~～])([０-９]{1,3}(?:，[０-９]{3})+円)$')
SPLIT_GAP = 3.0


@dataclass
class Carried(Glyph):
    printed: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)

    @property
    def original(self) -> tuple[float, float, float, float]:
        return self.printed


def cut_tail(run: list[Glyph], count: int) -> list[Glyph]:
    glyphs = list(run)
    while count and glyphs:
        last = glyphs.pop()
        if len(last.text) > count:
            keep = len(last.text) - count
            width = (last.x1 - last.x0) / len(last.text)
            glyphs.append(Glyph(last.text[:keep], last.x0, last.y0, last.x0 + keep * width, last.y1, last.page, last.offset))
            break
        count -= len(last.text)
    return glyphs


def drop_units(words: list[Glyph]) -> list[Glyph]:
    dropped, replaced = set(), {}
    for page in sorted({w.page for w in words}):
        for line in lines([w for w in words if w.page == page]):
            parts = runs(line)
            for index, run in enumerate(parts):
                shown = normalize(text(run))
                if UNIT_TOUCHING.fullmatch(shown):
                    kept = cut_tail(run, len(UNIT))
                elif shown == UNIT and index and is_amount(normalize(text(parts[index - 1]))) \
                        and run[0].x0 - parts[index - 1][-1].x1 <= run[0].y1 - run[0].y0:
                    kept = []
                else:
                    continue
                for position, glyph in enumerate(run):
                    if position >= len(kept):
                        dropped.add(id(glyph))
                    elif kept[position] is not glyph:
                        replaced[id(glyph)] = kept[position]
    result = []
    for word in words:
        if id(word) in replaced:
            result.append(replaced[id(word)])
        elif id(word) not in dropped:
            result.append(word)
    return result


def title(name: list[Glyph]) -> tuple[str, str | None, str] | None:
    value = normalize(text(name))
    if PAGE_INDEX.match(value):
        return None
    match = ABOLISHED_TITLE.match(value)
    if match:
        return match.group(2), None, match.group(1)
    match = PAREN_LEVEL_TITLE.match(value)
    if match:
        return match.group(1), None, match.group(2)
    match = PREFIXED.match(value)
    if match:
        return match.group(1) or match.group(2), match.group(3), match.group(4)
    match = SUFFIXED.match(value)
    if match:
        return match.group(2), match.group(1), match.group(3)
    if (bare := document_quirk('unnumbered_titles')) is not None:
        return bare.module.title(value)
    return None


def titles(logical: layout.Logical, heading: str | list[str] | None) -> list[tuple[str, str, str, list[Glyph], tuple | list | None]]:
    found = []
    codeless = document_quirk('codeless_titles')
    pages = sorted({g.page for g in logical.outside})
    entries = []
    for line in (line for page in pages for line in lines([g for g in logical.outside if g.page == page])):
        if any(logical.below_foot(g) for g in line):
            continue
        for parts in title_segments(runs(line)):
            amounts = []
            while len(parts) > 1 and is_amount(normalize(text(parts[-1]))):
                amounts.insert(0, parts.pop())
            name = [g for part in parts for g in part]
            entries.append((title(name), normalize(text(name)), name, amounts))
    titled = codeless.module.assign([(t, v, n, bool(a)) for t, v, n, a in entries]) if codeless is not None and entries \
        else [e[0] for e in entries]
    for found_title, (_, _, name, amounts) in zip(titled, entries):
        if found_title is None:
            continue
        level, code, label = found_title
        if isinstance(heading, list):
            amount = list(zip(heading, amounts)) or None
        else:
            amount = (heading, amounts[0]) if amounts and heading else None
        found.append((level, code, label, name, amount))
    return found


MARK = re.compile(r'^(?:[(（](款|項)[)）]|第?[0-9]+(款|項))')
UNIT_NOTE = re.compile(r'^[(（]単位[:：]')


def title_segments(parts: list[list[Glyph]]) -> list[list[list[Glyph]]]:
    segments: list[list[list[Glyph]]] = []
    if (glued := document_quirk('glued_titles')) is not None:
        parts = glued.module.split(parts)
    bare = document_quirk('unnumbered_titles')
    skipping_unit = False
    for index, run in enumerate(parts):
        shown = normalize(text(run))
        if skipping_unit:
            skipping_unit = not shown.endswith(('）', ')'))
            continue
        if UNIT_NOTE.match(shown) or shown.startswith(('（単位', '(単位')):
            skipping_unit = not shown.endswith(('）', ')'))
            continue
        opens = MARK.match(shown) or (bare is not None and bare.module.opens(shown))
        abolished = PAREN_NAME.match(shown) and index + 1 < len(parts) \
            and ABOLISHED_MARK.match(normalize(text(parts[index + 1])))
        if not segments or ((opens or abolished) and any(c in '款項' for part in segments[-1] for c in text(part))):
            segments.append([run])
        else:
            segments[-1].append(run)
    return segments


def extend_columns(page):
    horizontals = [r for r in page.rules if not r.vertical]
    verticals = [r for r in page.rules if r.vertical]
    if not horizontals or not verticals:
        return page
    left, right = min(r.x0 for r in horizontals), max(r.x1 for r in horizontals)
    full = full_rules(page)
    added = []
    for rule in verticals:
        if not left - 1 <= rule.x0 <= right + 1:
            continue
        reach = FULL_REACH + (SKEWED_REACH if layout.LINE_TOLERANCE.get() > 2.0 else 0)
        above = [y for y in full if y <= rule.y0 + reach]
        below = [y for y in full if y >= rule.y1 - reach]
        if above and above[-1] > full[0] and rule.y0 - above[-1] > 1:
            added.append(Rule(rule.x0, above[-1], rule.x0, rule.y0))
        if below and below[0] - rule.y1 > 1:
            added.append(Rule(rule.x0, rule.y1, rule.x0, below[0]))
    return replace(page, rules=[*page.rules, *added]) if added else page


def drop_outside_columns(page):
    full = full_rules(page)
    if len(full) < 2:
        return page
    top, bottom = full[0], full[-1]
    kept = [r for r in page.rules if not r.vertical or (r.y1 >= top - 1 and r.y0 <= bottom + 1)]
    return replace(page, rules=kept) if len(kept) < len(page.rules) else page


HEADLESS_LINE = 15


def headless_top(page) -> tuple[float, float] | None:
    full = full_rules(page)
    if len(full) < 3:
        return None
    left = min(r.x0 for r in page.rules if not r.vertical)
    right = max(r.x1 for r in page.rules if not r.vertical)
    columns = [r for r in page.rules if r.vertical and left + 1 < r.x0 < right - 1]
    top = full[0]
    for upper, lower in zip(full[1:], full[2:]):
        if any(r.y0 < lower - 1 and r.y1 > upper + 1 for r in columns):
            continue
        first = [w for w in page.words if left < (w.x0 + w.x1) / 2 < right and top < (w.y0 + w.y1) / 2 < top + HEADLESS_LINE]
        if any(re.search(r'[0-9０-９]', w.text) for w in first):
            return top, upper
        return None
    return None


def in_headless_top(page, found: tuple[float, float]):
    top, gap = found
    left = min(r.x0 for r in page.rules if not r.vertical)
    right = max(r.x1 for r in page.rules if not r.vertical)
    return lambda w: left < (w.x0 + w.x1) / 2 < right and top < (w.y0 + w.y1) / 2 < gap


def without_headless_rules(page, found: tuple[float, float]):
    gap = found[1]
    return replace(page, rules=[r for r in page.rules if not (r.vertical and r.y1 <= gap + 1)
                                and not (not r.vertical and r.y0 <= gap + 1)])


def read_headless_rows(logicals: list[layout.Logical], upper: dict) -> None:
    for logical in logicals:
        for band in logical.bands:
            for word in upper.get(band.page, ()):
                start = word.x0 + min(2, (word.x1 - word.x0) / 2)
                if re.match(r'^[△▲]|.*,[0-9]{3}', word.text) and is_amount(word.text):
                    start = (word.x0 + word.x1) / 2
                if band.x0 - band.offset < start < band.x1 - band.offset:
                    band.words.append(Glyph(word.text, word.x0 + band.offset, word.y0, word.x1 + band.offset, word.y1,
                                            band.page, band.offset))
            band.words.sort(key=lambda g: (g.y0, g.x0))


SPLIT_RULE_GAP = 100


def full_rules(page) -> list[float]:
    horizontals = [r for r in page.rules if not r.vertical]
    if not horizontals:
        return []
    left, right = min(r.x0 for r in horizontals), max(r.x1 for r in horizontals)
    reach = FULL_REACH + STACKED_SHIFT
    whole = sorted(r.y0 for r in layout._joined(horizontals) if r.x0 <= left + reach and r.x1 >= right - reach)
    if layout.LINE_TOLERANCE.get() > 2.0:
        verticals = sorted({round(r.x0) for r in page.rules if r.vertical and r.y1 - r.y0 > 40})
        first = next((x for x in verticals if x > left + reach), None)
        whole = sorted({*whole, *(r.y0 for r in layout._joined(horizontals) if first is not None
                                   and left + reach < r.x0 < first - 10 and r.x1 >= right - reach)})
        last = next((x for x in reversed(verticals) if x < right - reach), None)
        whole = sorted({*whole, *(r.y0 for r in layout._joined(horizontals) if last is not None
                                   and r.x0 <= left + reach and last - 10 < r.x1 < right - reach)})
        if last is not None:
            pieces = sorted(layout._joined(horizontals), key=lambda r: r.x0)
            for start in (r for r in pieces if r.x0 <= left + reach):
                end, edge = start, start.x1
                for piece in pieces:
                    if piece.x0 > end.x0 and piece.x0 <= edge + 3 and abs(piece.y0 - end.y0) <= SKEWED_STEP:
                        end, edge = piece, max(edge, piece.x1)
                if end is not start and edge > last - 10:
                    whole = sorted({*whole, start.y0})
        whole = sorted({*whole, *(r.y0 for r in layout._joined(horizontals) if first is not None and last is not None
                                   and r.x0 < first + 3 and r.x1 > last - 3)})
    if whole:
        return whole
    if (spread := document_quirk('spread_stacked_tables')) is not None:
        return spread.module.full_rules(horizontals, layout._joined, FULL_REACH)
    joined = []
    for y in sorted({r.y0 for r in horizontals}):
        pieces = sorted((r.x0, r.x1) for r in horizontals if abs(r.y0 - y) <= 0.5)
        if pieces[0][0] > left + FULL_REACH:
            continue
        reach = pieces[0][1]
        for x0, x1 in pieces[1:]:
            if x0 - reach > SPLIT_RULE_GAP:
                break
            reach = max(reach, x1)
        if reach >= right - FULL_REACH and (not joined or y - joined[-1] > 0.5):
            joined.append(y)
    return joined


def between_tables(logical: layout.Logical, verticals: dict, full: dict) -> list[tuple[layout.Band, Glyph]]:
    candidates = []
    for band in logical.bands:
        rules = full[band.page]
        for word in band.words:
            if not stacked_titles.between_tables(word, band, verticals[band.page]):
                continue
            middle = (word.y0 + word.y1) / 2
            above = [y for y in rules if y < middle]
            below = [y for y in rules if y > middle]
            if above and below:
                candidates.append((band, word, (band.page, above[-1], below[0])))
    moved = []
    codeless = document_quirk('codeless_titles')
    for stretch in dict.fromkeys(c[2] for c in candidates):
        inside = [(band, word) for band, word, at in candidates if at == stretch]
        glyphs = [Glyph(w.text, *w.original, w.page, 0) for _, w in inside]
        last = None
        entries = []
        for line in lines(glyphs):
            parts = runs(line)
            amounted = len(parts) > 1 and is_amount(normalize(text(parts[-1])))
            while len(parts) > 1 and is_amount(normalize(text(parts[-1]))):
                parts.pop()
            name = [g for part in parts for g in part]
            entries.append((title(name), normalize(text(name)), name, amounted, line))
        titled = codeless.module.assign([e[:4] for e in entries]) if codeless is not None and entries else [e[0] for e in entries]
        for found, (_, value, _, _, line) in zip(titled, entries):
            if found is not None or PAGE_INDEX.match(value):
                last = max(g.y1 for g in line)
        if last is not None:
            moved.extend((band, word) for band, word in inside if (word.y0 + word.y1) / 2 <= last)
    return moved


def subject_events(logical: layout.Logical) -> list[tuple]:
    events = [((t[3][0].page, t[3][0].y0), ('title', index)) for index, t in enumerate(logical.level_titles or [])]
    for band in logical.bands:
        if not band.header or band.header[-1] != '目':
            continue
        for line in lines(band.words):
            shown = normalize(text(line))
            code = re.match(r'^([0-9]+)\D', shown)
            if shown == '計':
                events.append(((line[0].page, line[0].y0), ('total',)))
            elif code:
                events.append(((line[0].page, line[0].y0), ('moku', code.group(1))))
            elif shown[:1] in '(（':
                events.append(((line[0].page, line[0].y0), ('moku', None)))
    return [event for _, event in sorted(events, key=lambda e: e[0])]


def complete_titles(logicals: list[layout.Logical]) -> None:
    kan, kou = None, None
    opened, closed, kous_of = {}, set(), {}
    zero = document_quirk('zero_coded_drops')
    for logical in logicals:
        for event in subject_events(logical):
            if event[0] == 'title':
                level, code = logical.level_titles[event[1]][:2]
                if level == '款':
                    kan = code
                    kous_of.setdefault(kan, [])
                else:
                    if (kan, code) != kou:
                        kou = (kan, code)
                        if kou not in kous_of.setdefault(kan, []):
                            kous_of[kan].append(kou)
            elif event[0] == 'moku' and kou is not None and kou not in opened:
                opened[kou] = event[1] in (zero.module.OPENING_CODES if zero is not None else ('1',)) \
                    or (event[1] is None and kou[1] is None)
            elif event[0] == 'total' and kou is not None:
                closed.add(kou)
    whole_kou = {k for k in opened if opened[k] and k in closed}
    whole_kan = {k for k, kous in kous_of.items()
                 if kous and (kous[0][1] == '1' or (k is None and kous[0][1] is None))
                 and all(k2 in whole_kou for k2 in kous)}
    kan = None
    for logical in logicals:
        kept = []
        for level, code, name, glyphs, amount in logical.level_titles or []:
            if level == '款':
                kan = code
            whole = kan in whole_kan if level == '款' else (kan, code) in whole_kou
            kept.append((level, code, name, glyphs, amount if whole else None))
        logical.level_titles = kept


def amounts_only(line: list[Glyph]) -> bool:
    return bool(line) and all(is_amount(text(run)) for run in runs(sorted(line, key=lambda w: w.x0)))


def priced(run: list[Glyph]) -> bool:
    return is_amount(re.sub(r'千?円$', '', normalize(text(run))))


def has_amount(line: list[Glyph]) -> bool:
    parts = runs(sorted(line, key=lambda w: w.x0))
    named = next((i for i, run in enumerate(parts) if not is_amount(text(run))), len(parts))
    return any(priced(run) for run in parts[named + 1:])


YEN = re.compile(r'^[０-９]{1,3}(?:，[０-９]{3})+円$')


def join_split_yen(words: list[Glyph]) -> list[Glyph]:
    result: list[Glyph] = []
    for word in sorted(words, key=lambda w: (w.page, round((w.y0 + w.y1) / 2), w.x0)):
        last = result[-1] if result else None
        if (last is not None and last.page == word.page and abs(last.y0 - word.y0) < 1 and 0 <= word.x0 - last.x1 < 0.5
                and re.fullmatch(r'[０-９，]+', last.text) and YEN.match(last.text + word.text)):
            result[-1] = Glyph(last.text + word.text, last.x0, last.y0, word.x1, max(last.y1, word.y1), last.page, last.offset)
            continue
        result.append(word)
    return result


def split_glued_yen(words: list[Glyph]) -> list[Glyph]:
    result = []
    for word in words:
        found = GLUED_YEN.match(word.text)
        if not found:
            result.append(word)
            continue
        width = (word.x1 - word.x0) / len(word.text)
        cut = word.x0 + len(found.group(1)) * width
        result.append(Glyph(found.group(1), word.x0, word.y0, cut - SPLIT_GAP, word.y1, word.page, word.offset))
        result.append(Glyph(found.group(2), cut, word.y0, word.x1, word.y1, word.page, word.offset))
    return result


COUNT = re.compile(r'^[０-９]+(人|グループ|件|団体)$')
COUNT_LINE = re.compile(r'^[０-９]{1,3}(?:，[０-９]{3})*(人|世帯|件|か所|団体|グループ)$')


def rejoin_total_tails(words: list[Glyph]) -> list[Glyph]:
    moved, dropped = {}, set()
    for page in sorted({w.page for w in words}):
        found = lines([w for w in words if w.page == page])
        for above, line in zip(found, found[1:]):
            line = sorted(line, key=lambda w: w.x0)
            parts = runs(line)
            if len(parts) == 1 and COUNT_LINE.match(text(parts[0])) and has_amount(above):
                dropped.update(id(w) for w in line)
                continue
            if len(parts) != 2 or not above or has_amount(above):
                continue
            head = text(parts[0])
            last = max(above, key=lambda w: w.x1)
            if normalize(head) == '計' and is_amount(text(parts[1])) and parts[0][0].x0 < last.x1:
                start = last.x1
            elif COUNT.match(head) and YEN.match(text(parts[1])):
                start = last.x1 + (last.y1 - last.y0)
            else:
                continue
            for glyph in parts[0]:
                width = glyph.x1 - glyph.x0
                moved[id(glyph)] = Carried(glyph.text, start, last.y0, start + width, last.y1, glyph.page, glyph.offset, glyph.original)
                start += width
    return [moved.get(id(w), w) for w in words if id(w) not in dropped]


def carry_amounts(logicals) -> None:
    for before, after in zip(logicals, logicals[1:]):
        for band in after.bands:
            if band.kind != 'label' or not band.words or layout._subject(band):
                continue
            target = next((b for b in before.bands if b.kind == 'label' and b.header == band.header and b.words), None)
            if target is None:
                continue
            first = lines(band.words)[0]
            last = lines(target.words)[-1]
            if not amounts_only(first) or has_amount(last):
                continue
            if (split := document_quirk('split_name_bands')) is not None and split.module.beside_name(band, first, after.bands):
                continue
            anchor = last[0]
            gone = {id(w) for w in first}
            band.words = [w for w in band.words if id(w) not in gone]
            target.words = target.words + [Carried(w.text, w.x0 - w.offset + anchor.offset, anchor.y0, w.x1 - w.offset + anchor.offset,
                                                   anchor.y1, w.page, anchor.offset, w.original) for w in first]


FULL_WIDTH_DIGIT = re.compile(r'^[０-９]')


def join_full_width(words: list[Word]) -> list[Word]:
    result: list[Word] = []
    for word in sorted(words, key=lambda w: (round((w.y0 + w.y1) / 2), w.x0)):
        last = result[-1] if result else None
        if (last is not None and FULL_WIDTH_DIGIT.match(last.text) and abs((last.y0 + last.y1) / 2 - (word.y0 + word.y1) / 2) < 1
                and abs(word.x0 - last.x1) < 0.5):
            result[-1] = Word(last.text + word.text, last.x0, min(last.y0, word.y0), word.x1, max(last.y1, word.y1))
            continue
        result.append(word)
    return result


OVERSHOOT = 1.5


def inside_rules(words: list[Word], rules) -> list[Word]:
    verticals = [r for r in rules if r.vertical]
    result = []
    for word in words:
        middle = (word.y0 + word.y1) / 2
        if word.text[-1:].isdigit():
            crossing = [r.x0 for r in verticals if r.y0 <= middle <= r.y1 and word.x1 - OVERSHOOT < r.x0 < word.x1
                        and r.x0 - word.x0 > (word.x1 - word.x0) / 2]
            if crossing:
                word = Word(word.text, word.x0, word.y0, min(crossing), word.y1)
        result.append(word)
    return result


def join_facing(logicals: list[layout.Logical]) -> list[layout.Logical]:
    result: list[layout.Logical] = []
    subject = lambda logical: any(layout._subject(band) for band in logical.bands)
    for logical in logicals:
        previous = result[-1] if result else None
        if (previous is not None and len(previous.pages) == 1 and len(logical.pages) == 1 and subject(previous)
                and not subject(logical) and logical.pages[0] == previous.pages[0] + 1):
            offset = max(b.x1 for b in previous.bands) + 10 - min(b.x0 for b in logical.bands)
            for band in logical.bands:
                band.x0 += offset; band.x1 += offset; band.offset = offset
                band.spans = [(a + offset, b + offset, t) for a, b, t in band.spans]
                for word in band.words:
                    word.x0 += offset; word.x1 += offset; word.offset = offset
            previous.pages.extend(logical.pages)
            previous.bands.extend(logical.bands)
            previous.unit = previous.unit or logical.unit
            previous.outside.extend(logical.outside)
            previous.foot.update(logical.foot)
            previous.ocr = previous.ocr or logical.ocr
            previous.column_units.update(logical.column_units)
            continue
        result.append(logical)
    return result


CARRIED = re.compile(r'^[0-9,\s]*[(（][^()（）]+[)）]$')


def carried_names(logical: layout.Logical) -> list[Glyph]:
    found = []
    for page in sorted({w.page for band in logical.bands for w in band.words}):
        subject = [w for band in logical.bands if layout._subject(band) for w in band.words if w.page == page]
        rows = lines(subject)
        if not rows:
            continue
        rows = sorted(rows, key=lambda line: min(g.y0 for g in line))
        breakdown_axes = {band.header[0] for band in logical.bands
                          if band.kind == 'label' and band.header and not layout._subject(band)}
        index = 0
        while index < len(rows):
            first = rows[index]
            top, bottom = min(g.y0 for g in first), max(g.y1 for g in first)
            middle = (top + bottom) / 2
            priced_row = any(is_amount(w.text) and w.y0 <= middle <= w.y1 for band in logical.bands
                             if band.kind == 'amount' and band.header and band.header[0] not in breakdown_axes
                             for w in band.words if w.page == page)
            if priced_row:
                break
            shown = normalize(''.join(g.text for g in first))
            wrapped = index + 1 < len(rows) and normalize(''.join(g.text for g in rows[index + 1]))
            if not CARRIED.match(shown) and (across := document_quirk('carried_names_across_rules')) is not None:
                rest = across.module.tail(first, logical.bands, page)
                if rest and CARRIED.match(shown + normalize(''.join(g.text for g in rest))):
                    found.extend(first + rest)
                    index += 1
                    continue
            if CARRIED.match(shown):
                found.extend(first)
                index += 1
            elif wrapped and CARRIED.match(shown + wrapped) and not re.search(r'[)）]', shown):
                found.extend(first + rows[index + 1])
                index += 2
            else:
                break
    return found


def opened(opening: list[dict], repeated: list[Glyph]) -> list[tuple]:
    first = sorted((g for g in repeated if g.page == min(w.page for w in repeated)), key=lambda g: g.x0) if repeated else []
    shown = normalize(''.join(g.text for g in first))
    digits = ''.join(re.findall(r'[0-9]', shown.split('(')[0].split('（')[0]))
    if not first or digits != ''.join(entry['code'] for entry in opening):
        raise ValueError(f'The opening the settings name is not the line the volume repeats first: {shown!r}')
    left, right = first[0].x0, first[-1].x1
    step = (right - left) / len(opening)
    return [(entry['level'], entry['code'], entry['name'],
             [replace(first[0], text=entry['code'], x0=left + i * step, x1=left + (i + 1) * step)], None)
            for i, entry in enumerate(opening)]


def read(pages, **options):
    extended, upper = [], {}
    for page in pages:
        page.words = join_full_width(page.words)
        wide = drop_outside_columns(page)
        headless = headless_top(wide)
        inside = in_headless_top(wide, headless) if headless else None
        wide = without_headless_rules(wide, headless) if headless else wide
        wide = wide if options.get('row_gaps') else extend_columns(wide)
        page.words = inside_rules(page.words, wide.rules)
        if headless:
            upper[page.number] = [w for w in page.words if inside(w)]
        extended.append(replace(wide, words=[w for w in page.words if not inside(w)] if headless else page.words))
    pages = extended
    logicals = layout.logical_pages(pages, **options)
    if (options.get('header') or {}).get('facing_pages'):
        logicals = join_facing(logicals)
    read_headless_rows(logicals, upper)
    heading = (options.get('header') or {}).get('title_amount')
    full = {page.number: full_rules(page) for page in pages}
    verticals = {page.number: [rule for rule in page.rules if rule.vertical and rule.y1 - rule.y0 >= stacked_titles.MIN_RULE]
                 for page in pages}
    opening = (options.get('header') or {}).get('opening')
    for index, logical in enumerate(logicals):
        moved = between_tables(logical, verticals, full)
        repeated = carried_names(logical) if (options.get('header') or {}).get('carried_names') else []
        carried = {id(w) for w in repeated}
        gone = {id(w) for _, w in moved} | carried
        for band in logical.bands:
            band.words = rejoin_total_tails(join_split_yen(split_glued_yen(drop_units([w for w in band.words if id(w) not in gone]))))
        logical.outside.extend(Glyph(w.text, *w.original, w.page, 0) for _, w in moved)
        logical.level_titles = titles(logical, heading)
        if opening and index == 0 and logical.pages[0] == 1:
            logical.level_titles = opened(opening, repeated) + logical.level_titles
            logical.opening = True
    carry_amounts(logicals)
    if heading and not (options.get('header') or {}).get('volume_titles'):
        complete_titles(logicals)
    return logicals
