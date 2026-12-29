from __future__ import annotations

from collections import Counter, defaultdict
from bisect import bisect_right
from math import floor
from dataclasses import dataclass, field, replace
import hashlib
import re
import unicodedata

from ingestion.generic.patterns import WORKFLOW, Quirk, document_quirk, load as load_pattern, quirk
from ingestion.generic.notes import annotation_keyword, kind_of, reads_as_note
from ingestion.lib.node_tables import amount_phase, phase_dictionary
from shared.amount import number
from ingestion.generic.layout import (SIGNS, SUBJECT_LEVELS, UNIT_CELL, Band, Glyph, Logical, is_amount, kind_heading, lines,
                                      DAI_FOLLOW, DEPARTMENT_LINE, HEAD_COUNT_END, normalize, runs, text, unparen)

OPENS_ITEM = re.compile(r'(?![0-9,]+人$|[0-9]+号線)[0-9]|[〇○●◎□■◇◆]')
BRACKETED = re.compile(r'[(（][^()（）]*[)）]')
FUNDING_NOTE = re.compile(r'(?:特財|特定財源|財源)[:：]')
SETSU_NAME = re.compile(
    r'(?:報酬|給料|職員手当等|共済費|災害補償費|恩給及び退職年金|報償費|旅費|交際費|需用費|役務費|委託料|使用料及び賃借料|工事請負費|原材料費'
    r'|公有財産購入費|備品購入費|負担金、?補助及び交付金|扶助費|貸付金|補償、?補填及び賠償金|償還金、?利子及び割引料|投資及び出資金|積立金|寄附金'
    r'|公課費|繰出金)[0-9,.()]*')
LONE_TAIL = re.compile(r'料|金|費|酬|担金|助金|付金|託料|事業|業費')
LEADING_MARK = re.compile(r'[・･•●○◎■□◆◇]')
HEAD_COUNT_LINE = re.compile(r'^(?:職員数|委員|議員|職員|一般職員|特別職|延)?[0-9,]+[人名]|数[0-9,]+人')
CALCULATION = re.compile(r'[0-9,]+円?[×✕]')
FORMULA = re.compile(r'[0-9,]+円?[×✕]|円.*[×✕+＋]|[×✕][0-9]')
ABOLISHED = re.compile(r'[(（]廃([款項目節])整理[)）]')
CODE = re.compile(r'^[(（]?([0-9０-９]{1,4})(?:[)）](?:[.．](?=[^0-9０-９]|$))?|(?:[.．](?=[^0-9０-９]|$))?(?=[^0-9)）]|$))')
DAI_CODE = re.compile(r'^第([0-9０-９]{1,4})[款項目節]' + DAI_FOLLOW)
UNIT_NOTATION = re.compile(r'[(（]単位[:：][^()（）]*[)）]')
BARE_CODE = re.compile(r'^[0-9０-９]{1,4}$')
READING = re.compile(r'[(（][ァ-ヶー]+[)）]')
BRACKET_PAIRS = {')': '(', ']': '['}
BRACKETS = {'(', ')', '（', '）'}
AGE = re.compile(r'(歳|歲|箇月|か月|ヶ月|ケ月|カ月)')
AGE_WORD = re.compile(r'(?:歳|歲)(?:児|以上|未満|以下|から|まで|[0-9０-９～〜~・])|箇月|か月|ヶ月|ケ月|カ月')
CODE_LED = re.compile(r'^[0-9０-９]{1,4}[^0-9０-９,，.．]')
TRANSFER = re.compile(r'(流用|充用|充当|予備費支出|予備費充当|予備費[よか]り|第[0-9０-９]+節[へか]|^第[0-9０-９]+[款項目節]|^[○〇●]?同[款項目])')
ENDED_TRANSFER = re.compile(r'(?:流用|充用)$')


def ends_a_name(name: str) -> bool:
    return name.count('(') + name.count('（') < name.count(')') + name.count('）')


def unclosed(name: str) -> bool:
    return name.count('(') + name.count('（') > name.count(')') + name.count('）')


def closes_bracket(previous: Item | None, label: list, money: list, code: str | None, left_slack: float) -> bool:
    if (previous is None or code is not None or not label or money or not unclosed(previous.name)
            or normalize(text(label)).startswith(('(', '（'))):
        return False
    first, last = previous.lines[0][0], previous.lines[-1][0]
    return (label[0].page == last.page and label[0].x0 >= first.x0 - left_slack
            and 0 <= label[0].y0 - last.y1 <= .8 * (first.y1 - first.y0))


def ends_transfer(name: str) -> bool:
    while name[-1:] in (')', '）'):
        depth = 0
        for index in range(len(name) - 1, -1, -1):
            depth += name[index] in ')）'
            depth -= name[index] in '(（'
            if depth == 0:
                break
        else:
            break
        name = name[:index]
    return ENDED_TRANSFER.search(name) is not None


SUPPLEMENT_ROUND = re.compile(r'第[0-9０-９]+次補正')
REVISION_HISTORY = '補正経過'
REVISION_LABEL = re.compile(r'[(（]?第[0-9０-９]+次補正[)）]?')
PAREN_AMOUNT = re.compile(r'[(（][△▲\-]?[0-9][0-9,]*[)）]')
line_middle = lambda line: sum((g.y0 + g.y1) / 2 for g in line) / len(line)
money_page = lambda line: line[0].page
STACKED_KIND = re.compile(r'(翌年度)?(繰越明許費?|事故繰越し?|継続費逓次繰越|不用額)|' + SUPPLEMENT_ROUND.pattern)
HEADING_INDENT = 6
WIDE_DIGITS = re.compile(r'[０-９]+')
TOTAL = re.compile(r'(合計|総計)$|^計$')
RESERVE_DESTINATION = re.compile(r'へ(?:予備費)?(?:充当|充用|補充)?$')

NUMBER_SLACK = 6.0


@dataclass
class Group:
    bands: list[Band]
    axis: str
    subject: bool
    mode: str = 'bands'
    levels: int | None = None
    kana: Quirk | None = field(default=None, compare=False, repr=False)
    numbers_right: Quirk | None = field(default=None, compare=False, repr=False)
    closing_department: tuple[str | None] | None = field(default=None, compare=False, repr=False)
    closing_project: tuple[str, str, list[Glyph]] | None = field(default=None, compare=False, repr=False)

    @property
    def x0(self) -> float:
        return self.bands[0].x0

    @property
    def x1(self) -> float:
        return self.bands[-1].x1


@dataclass
class Item:
    group: Group
    page: int
    lines: list[list[Glyph]]
    code: str | None
    name: str
    indent: float
    level: int | None = None
    level_name: str | None = None
    amounts: list[tuple[str, list[Glyph]]] = field(default_factory=list)
    role: str = 'node'
    key: str | None = None
    parent: 'Item | None' = None
    depth: int | None = None
    fixed_anchor: float | None = None
    heading: bool = False
    decided: bool = False
    hint: str | None = None
    title_depth: int = 1
    unnumbered_shift: int = 0
    level_start: float | None = None
    department: str | None = None
    opened_department: tuple[str | None] | None = None
    project: tuple[str, str, list[Glyph]] | None = None
    name_aligned: float = 0.0
    kinds: list[tuple[list[Glyph], list[Glyph], str]] = field(default_factory=list)
    shift: float = 0.0
    sums: bool = False

    @property
    def glyphs(self) -> list[Glyph]:
        return [g for line in self.lines for g in line]

    @property
    def y0(self) -> float:
        return min(g.y0 for g in self.glyphs)

    @property
    def y1(self) -> float:
        return max(g.y1 for g in self.glyphs)

    @property
    def anchor(self) -> float:
        if self.fixed_anchor is not None:
            return self.fixed_anchor
        for line in self.lines:
            if self.code is not None and CODE.match(normalize(text(line))):
                return sum((g.y0 + g.y1) / 2 for g in line) / len(line)
        line = self.lines[0]
        return sum((g.y0 + g.y1) / 2 for g in line) / len(line)


SUBJECT_PATTERNS = ('bands', 'names', 'indent')
SUBJECT_CELL = re.compile(r'(?:[(（]?[款項目][)）]?[・･、,，]?)+')


def subject_header(header: tuple[str, ...]) -> bool:
    cells = [re.sub(r'\s+', '', cell) for cell in header]
    return any('科目' in cell or SUBJECT_CELL.fullmatch(cell) for cell in cells)


def _breakdown_axis(band: Band, bands: list[Band]) -> str:
    if band.axis_header:
        return band.axis_header
    axis = band.header[-1] if band.header else '備考'
    page_end = max(b.x1 for b in bands if b.page == band.page)
    column = _column(band, bands)
    for x0, x1, label in reversed(band.spans[:-1]):
        covered = [b for b in bands if x0 - 1 <= b.center <= x1 + 1]
        if not all(any(b is c for c in column) or b.kind != 'label' for b in covered):
            continue
        if any(b.kind == 'amount' for b in covered) or (x1 >= page_end - 1 and band.x1 >= page_end - 1):
            return label
    return axis


def _column(band: Band, bands: list[Band]) -> list[Band]:
    ordered = sorted((b for b in bands if b.kind == 'label' and b.page == band.page and b.header == band.header),
                     key=lambda b: b.x0)
    if band not in ordered:
        return [band]
    start = end = ordered.index(band)
    while start > 0 and abs(ordered[start - 1].x1 - ordered[start].x0) < 1.5:
        start -= 1
    while end + 1 < len(ordered) and abs(ordered[end].x1 - ordered[end + 1].x0) < 1.5:
        end += 1
    return ordered[start:end + 1]


def groups(logical: Logical, pattern: str = 'bands') -> list[Group]:
    bands = sorted(logical.bands, key=lambda b: b.x0)
    return _groups(bands, load_pattern("subject", pattern).select(bands))


def code_columns(bands):
    subject_bands = []
    for index, band in enumerate(bands):
        if band.kind == 'label' and band.header and band.header[-1] in SUBJECT_LEVELS:
            if subject_bands and subject_bands[-1] is not bands[index - 1]:
                break
            subject_bands.append(band)
    levels = {band.header[-1] for band in subject_bands}
    return subject_bands, "bands", len(levels)


def column_groups(logical):
    bands = sorted(logical.bands, key=lambda b: b.x0)
    return _groups(bands, code_columns(bands))


def _groups(bands, selection):
    subject_bands, mode, count = selection
    result: list[Group] = []
    for band in bands:
        if band in subject_bands:
            if band is subject_bands[0]:
                result.append(Group(list(subject_bands), '科目', True, mode, count))
            continue
        if band.kind != 'label':
            continue
        last = result[-1] if result else None
        if (last is not None and not last.subject and any(last.bands[-1] is b for b in _column(band, bands))
                and last.bands[-1] is not band):
            last.bands.append(band)
            continue
        result.append(Group([band], _breakdown_axis(band, bands), False))
    return result


BULLET = re.compile(r'^[〇○●◎□■◇◆]')
SUBJECT_MARK = re.compile(r'^(?:[〇○◯]|[OＯ](?=[^\x00-\x7f０-９Ａ-Ｚａ-ｚ]))\s*')
CARRY_OVER_TAG = re.compile(r'[(（]?(?:一部)?(?:繰越明許費?|逓次繰越|事故繰越し?)[)）]?')
RATE_TAG = re.compile(r'[0-9]+/[0-9]+')
PAREN_TAIL = re.compile(r'(?:[(（][^()（）]*[)）])+$')
FUNDING_HEADING = '(特定財源の内訳'
YEAR_LED = re.compile(r'^([0-9]{1,2})(?:19|20)[0-9]{2}年')
COUNTED = re.compile(r'^[0-9０-９]+(?:番(?!号)|歳|階|年(?!金)|か月|ヶ月|箇所|世帯|人目|ミリ|キロ|メートル|インチ|時間(?!外))')
ONLY_COUNT = re.compile(r'^[0-9]+(?:(?:人|件|回|台|日|校|園|館|名|戸|か所|箇所)$|号線)')
GROUPED = re.compile(r'[△▲]?[0-9]{1,3}(?:,[0-9]{3})+')
YEN_AMOUNT = re.compile(r'[△▲]?[0-9]{1,3}(?:,[0-9]{3})+円')
LEADING_AMOUNT = re.compile(r'([△▲]?[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,3}(?=・(?:[^0-9]|$)))(?=[^0-9,])')


def has_text(name: str) -> bool:
    return any(c.isalpha() for c in normalize(name))


def is_account_code(name: str) -> bool:
    value = normalize(name)
    return (not has_text(value) and not value.startswith('-') and not any(c in value for c in ',△▲')
            and sum(c.isdigit() for c in value) >= 4)


def note_breakdown(items: list['Item'], subject_starts: tuple[float, ...] = (), min_parts: int = 2) -> None:
    for index, note in enumerate(items):
        if note.role != 'annotation' or note.code is not None or len(note.amounts) != 1:
            continue
        header, run = note.amounts[0]
        total = number(normalize(text(run)))
        kind = kind_of(PAREN_TAIL.sub('', note.name), words=True)
        if not total or total < 0 or kind is None:
            continue
        taken, running = [], 0
        subject = bisect_right(subject_starts, note.anchor)
        previous = note
        for follower in items[index + 1:]:
            if follower.role != 'node' or follower.code is not None or len(follower.amounts) != 1 \
                    or follower.amounts[0][0] != header or follower.kinds or not has_text(follower.name):
                break
            if (bisect_right(subject_starts, follower.anchor) != subject or follower.page != previous.page
                    or follower.y0 - previous.y1 > 1.8 * max(g.y1 - g.y0 for g in follower.glyphs)):
                break
            value = number(normalize(text(follower.amounts[0][1])))
            if value is None or value < 0 or running + value > total:
                break
            taken.append(follower)
            previous = follower
            running += value
            if running == total:
                break
        if running == total and len(taken) >= min_parts:
            for follower in taken:
                follower.role = 'annotation'
                follower.hint = kind


def _parenthesized(text: str) -> bool:
    return len(text) >= 2 and text[0] in ('(', '（') and text[-1] in (')', '）')


def _bracketed_amount(band: Band, money: list[Glyph]) -> bool:
    middle = sum((g.y0 + g.y1) / 2 for g in money) / len(money)
    page = money[0].page
    opens = [g for g in band.words if g.page == page and g.text in ('(', '（')
             and abs((g.y0 + g.y1) / 2 - middle) <= 2 and g.x1 <= money[0].x0]
    closes = [g for g in band.words if g.page == page and g.text in (')', '）')
              and abs((g.y0 + g.y1) / 2 - middle) <= 2 and g.x0 >= money[-1].x1]
    return bool(opens and closes)


def _stacked_word(glyph: Glyph) -> Glyph:
    if glyph.text == 'A':
        return replace(glyph, text='△')
    bare = glyph.text.rstrip(')）')
    if not (bare and is_amount(bare)):
        bare = glyph.text.strip('()（）<>＜＞')
    if bare in ('△', '▲') and bare != glyph.text:
        return replace(glyph, text=bare)
    return replace(glyph, text=bare) if bare != glyph.text and bare and is_amount(bare) else glyph


def _prolongs_katakana(before: list[Glyph], run: list[Glyph]) -> bool:
    if len(run) != 1 or run[0].text != 'ー' or not before or not re.search(r'[ァ-ヴ]$', before[-1].text):
        return False
    size = run[0].y1 - run[0].y0
    if run[0].x0 - before[-1].x1 <= size:
        return True
    pitch = before[-1].x0 - before[-2].x0 if len(before) > 1 and len(before[-2].text) == 1 else None
    return pitch is not None and abs(run[0].x0 - before[-1].x0 - pitch) <= 1


def _dai_run_matches(label: list[Glyph], prefix: str) -> bool:
    first = runs(label)
    return bool(first) and normalize(text(first[0])).strip('()（）[.．') == prefix


def _split_code(line_text: str, label: list[Glyph] | None = None, *, dai: bool = True) -> tuple[str | None, str]:
    found = CODE.match(line_text)
    if found and line_text[found.end():found.end() + 1] in ('～', '〜', '~'):
        return None, line_text
    if found and AGE.match(line_text, found.end()):
        return None, line_text
    if found and found.group(0) == found.group(1) and line_text.startswith('世紀', found.end()):
        return None, line_text
    if found and READING.match(line_text, found.end()):
        return None, line_text
    if not found and dai:
        found_dai = DAI_CODE.match(line_text)
        if found_dai and int(unicodedata.normalize('NFKC', found_dai.group(1))) != 0:
            if label is None or _dai_run_matches(label, line_text[:found_dai.end()]):
                return found_dai.group(1), line_text[found_dai.end():].strip()
    if found and int(unicodedata.normalize('NFKC', found.group(1))) == 0 and document_quirk('zero_codes') is not None:
        return found.group(1), line_text[found.end():].strip()
    if not found or int(unicodedata.normalize('NFKC', found.group(1))) == 0:
        if found:
            line_text = line_text[found.end():].strip()
        return None, BULLET.sub('', line_text)
    return found.group(1), line_text[found.end():].strip()


def line_height(item: Item) -> float:
    return max(g.y1 - g.y0 for g in item.glyphs)


def _cell(band: Band, y: float) -> tuple[float, float]:
    above = [r for r in band.rows if r <= y + .5]
    below = [r for r in band.rows if r > y + .5]
    return (above[-1] if above else band.body_top, below[0] if below else band.body_bottom)


def _split_line(line: list[Glyph], amount_brackets: bool = False, bare_amounts: bool = False,
                unit_marked=None) -> tuple[list[Glyph], list[list[Glyph]]]:
    parts = runs(line)
    if unit_marked is not None and parts:
        if (kept := unit_marked.module.amount_length(normalize(text(parts[-1])), unit_marked.value)) is not None:
            parts[-1] = _cut(parts[-1], kept)[0]
    closing = normalize(text(line))[-1:]
    if amount_brackets and closing in BRACKET_PAIRS:
        for start in range(len(parts) - 1, -1, -1):
            tail = [g for part in parts[start:] for g in part]
            shown = normalize(text(tail))
            if shown.startswith(BRACKET_PAIRS[closing]) and number(shown) is not None:
                return [g for part in parts[:start] for g in part], [tail]
        if len(parts) > 1 and normalize(text(line)).startswith(BRACKET_PAIRS[closing]):
            run = _cut(parts[-1], len(text(parts[-1])) - 1)[0]
            if run and is_amount(text(run)) and number(text(run)) is not None:
                return [g for part in parts[:-1] for g in part], [run]
        unread = document_quirk('unopened_brackets')
        letters = unread.module.LETTERS if unread is not None else 'CcＣ'
        take = 2 if len(parts) > 2 and normalize(text(parts[-1])) == closing else 1
        last = [g for part in parts[-take:] for g in part] if len(parts) > take else []
        unopened = re.fullmatch(rf'([{letters}]?)([△▲]?[0-9]{{1,3}}(?:,[0-9]{{3}})+)[)\]）］]', normalize(text(last)))
        if unopened and BRACKET_PAIRS[closing] not in normalize(text(line)):
            tail = _cut(last, len(unopened.group(1)))[1]
            tail = _cut(tail, len(unopened.group(2)))[0]
            if number(normalize(text(tail))) is not None:
                head = [g for part in parts[:-take] for g in part]
                return (unread.module.head(head, unopened.group(1)) if unread is not None else head), [tail]
        glyphs = [g for part in parts for g in part]
        if unread is not None and (split := unread.module.glued(glyphs)) is not None:
            return split
        flush = re.match(r'^(.*[^(\[（［])([(\[（［][△▲]?[0-9]{1,3}(?:,[0-9]{3})*[)\]）］])$', text(glyphs))
        if flush:
            head, tail = _cut(glyphs, len(flush.group(1)))
            if number(normalize(text(tail))) is not None:
                return head, [tail]
    if parts and len(parts[-1]) == 1 and YEN_AMOUNT.fullmatch(normalize(parts[-1][0].text)):
        glyph = parts[-1][0]
        width = (glyph.x1 - glyph.x0) / len(glyph.text)
        keep = len(glyph.text) - 1
        parts[-1] = [Glyph(glyph.text[:keep], glyph.x0, glyph.y0, glyph.x0 + keep * width, glyph.y1, glyph.page, glyph.offset)]
    if len(parts) >= 3 and CARRY_OVER_TAG.fullmatch(normalize(text(parts[-1]))) and is_amount(text(parts[-2])):
        parts.pop()
    if len(parts) >= 3 and RATE_TAG.fullmatch(normalize(text(parts[-1]))) and is_amount(text(parts[-2])):
        parts.insert(-1, parts.pop())
    if parts and (short_yen := document_quirk('short_yen_notes')) is not None \
            and (kept := short_yen.module.digits(normalize(text([g for part in parts for g in part])))) is not None:
        return [], [_cut([g for part in parts for g in part], kept)[0]]
    while parts and len(parts[-1]) > 1 and normalize(parts[-1][-1].text) == '円' and is_amount(text(parts[-1][:-1])):
        parts[-1] = parts[-1][:-1]
    while len(parts) > 1 and normalize(text(parts[-1])) == '円' and is_amount(text(parts[-2])):
        parts.pop()
    money = []
    if len(parts) > 1 and _prolongs_katakana([g for part in parts[:-1] for g in part], parts[-1]):
        parts[-2:] = [parts[-2] + parts[-1]]
    while parts and is_amount(text(parts[-1])) and len(parts) > 1:
        if not money and (listed := document_quirk('list_cut')) is not None and listed.module.cut(parts):
            break
        money.insert(0, parts.pop())
    if (not money and parts and len(parts[-1]) > 1 and (short := document_quirk('short_amounts_at_line_end')) is not None
            and short.module.ends_line(text(parts[-1][:-1]), normalize(parts[-1][-1].text))):
        money.append([parts[-1].pop()])
    if (numbered := document_quirk('numbered_names')) is not None and numbered.module.keeps(parts, money):
        parts.append(money.pop(0))
    if money and parts and (wide := document_quirk('wide_digits_in_names')) is not None \
            and wide.module.in_name([text(run) for run in money]):
        parts.extend(money)
        money = []
    if money and parts and (vowel := document_quirk('halfwidth_long_vowel')) is not None \
            and vowel.module.in_name(text(parts[-1]), text(money[0])):
        parts.append(money.pop(0))
    while len(money) > 1 and WIDE_DIGITS.fullmatch(text(money[0])) and GROUPED.fullmatch(normalize(text(money[-1]))) \
            and not WIDE_DIGITS.search(text(money[-1])):
        parts.append(money.pop(0))
    if len(parts) == 1 and normalize(text(parts[0])) == '0':
        return [], [parts[0]]
    if bare_amounts and len(parts) == 1 and re.fullmatch(r'[0-9]{1,3}', normalize(text(parts[0]))):
        return [], [parts[0]]
    if len(parts) == 1 and GROUPED.fullmatch(normalize(text(parts[0]))):
        return [], [parts[0]]
    if not money and parts:
        unit = len(parts) > 1 and normalize(text(parts[-1])) == '円'
        last = parts[-2] if unit else parts[-1]
        joined = text(last)
        found = re.match(r'^(.*[^0-9,△▲])([△▲]?[0-9]{1,3}(?:,[0-9]{3})+)$', joined)
        if found:
            head, tail = _cut(last, len(found.group(1)))
            if unit:
                parts.pop()
            parts[-1], money = head, [tail]
    return [g for part in parts for g in part], money


def _cut(glyphs: list[Glyph], cut: int) -> tuple[list[Glyph], list[Glyph]]:
    consumed = 0
    for index, glyph in enumerate(glyphs):
        if consumed + len(glyph.text) > cut:
            inner = cut - consumed
            if not inner:
                return glyphs[:index], glyphs[index:]
            width = (glyph.x1 - glyph.x0) / len(glyph.text)
            x = glyph.x0 + inner * width
            head = Glyph(glyph.text[:inner], glyph.x0, glyph.y0, x, glyph.y1, glyph.page, glyph.offset)
            tail = Glyph(glyph.text[inner:], x, glyph.y0, glyph.x1, glyph.y1, glyph.page, glyph.offset)
            return glyphs[:index] + [head], [tail] + glyphs[index + 1:]
        consumed += len(glyph.text)
    return glyphs, []


def _leading_amount(glyph: Glyph) -> Glyph:
    found = LEADING_AMOUNT.match(glyph.text)
    if not found:
        return glyph
    width = (glyph.x1 - glyph.x0) / len(glyph.text)
    return Glyph(found.group(1), glyph.x0, glyph.y0, glyph.x0 + len(found.group(1)) * width, glyph.y1, glyph.page, glyph.offset)


FUNDING_HEADINGS = {'その他', '一般会計繰入金', '一般財源', '国庫支出金', '国都支出金', '都支出金', '地方債', '市債', '保険料',
                    '介護保険料', '国民健康保険料', '支払基金交付金'}


def is_amount_kind(label: str) -> bool:
    known = {header for _, header in phase_dictionary()} - FUNDING_HEADINGS
    return label in known or re.fullmatch(r'(翌年度)?(繰越明許費?|事故繰越し?|継続費逓次繰越|不用額|本年度支出額|支出済額)', label) is not None


def amount_kind_label(label: str) -> str:
    bare = unparen(label)
    return label if is_amount_kind(label) else bare if bare is not None else label


def code_margins(logicals: list[Logical]) -> dict[str, set[int]]:
    votes: dict[tuple[str, int], list[int]] = defaultdict(lambda: [0, 0])
    for logical in logicals:
        for group in column_groups(logical):
            if group.subject:
                continue
            labels = [label for label in (_split_line(line)[0] for line in lines([w for band in group.bands for w in band.words])) if label]
            coded = [_split_code(normalize(text(label)), dai=False)[0] is not None for label in labels]
            centre = lambda label: sum((g.y0 + g.y1) / 2 for g in label) / len(label)
            cells: dict[tuple, list[float]] = defaultdict(list)
            for label, numbered in zip(labels, coded):
                if numbered and group.bands[0].rows:
                    cells[label[0].page, _cell(group.bands[0], centre(label))].append(label[0].x0)
            for label, numbered in zip(labels, coded):
                starts = cells.get((label[0].page, _cell(group.bands[0], centre(label))), [])
                if not numbered and len(starts) == 1 and starts[0] < label[0].x0 - 3:
                    continue
                for margin in _margins(label):
                    votes[group.axis, margin][0 if numbered else 1] += 1
    margins: dict[str, set[int]] = defaultdict(set)
    for (axis, x), (coded, plain) in votes.items():
        if coded > plain:
            margins[axis].update({x - 1, x, x + 1})
    return margins


def _margins(label: list[Glyph]) -> tuple[int, int]:
    first = label[0]
    raw = normalize(first.text)
    digits = len(raw) - len(raw.lstrip('0123456789'))
    height = first.y1 - first.y0
    full = sum(1 for c in first.text[:max(digits, 1)] if not c.isascii())
    width = (max(digits, 1) - full) * height / 2 + full * height
    return round(first.x0), 10000 + round(first.x0 + width)


def strip_ancestor_codes(group: Group) -> list[Glyph]:
    column = {id(w): index for index, band in enumerate(sorted(group.bands, key=lambda b: b.x0)) for w in band.words}
    removed: list[Glyph] = []
    for line in lines([w for band in group.bands for w in band.words]):
        label = sorted(line, key=lambda w: w.x0)

        def ruled(i: int) -> bool:
            return column[id(label[i])] != column[id(label[i + 1])]

        leading = 0
        while leading < len(label) and BARE_CODE.match(normalize(label[leading].text)):
            leading += 1
        codes = leading
        if 0 < leading < len(label) and CODE_LED.match(normalize(label[leading].text)) and ruled(leading - 1):
            codes += 1
        if codes >= 2 and all(label[i + 1].x0 > label[i].x0 and (label[i + 1].x0 - label[i].x1 >= 2 or ruled(i))
                              for i in range(codes - 1)):
            removed.extend(label[:codes - 1])
    gone = {id(g) for g in removed}
    for band in group.bands:
        band.stripped_codes = band.stripped_codes or any(id(w) in gone for w in band.words)
        band.words = [w for w in band.words if id(w) not in gone]
    return removed


def entries_of(group: Group, margins: set[int] | None = None, amount_brackets: bool = False,
               bare_amounts: bool = False, numbers=None, long_numbers=None, stops=None, name_line=None,
               projects=None, unit_marked=None, under_name=None) -> list[tuple]:
    entries = []
    for line in lines([w for band in group.bands for w in band.words]):
        label, money = _split_line(line, amount_brackets, bare_amounts, unit_marked)
        line_text = normalize(text(label))
        if label and not money and UNIT_NOTATION.fullmatch(line_text):
            continue
        code, name = _split_code(line_text, label, dai=group.subject)
        gap = narrow.module.GAP if (narrow := document_quirk('narrow_number_gaps')) is not None else 2
        if (code is None and len(label) > 1 and margins is not None and margins & set(_margins(label))
                and re.fullmatch(r'[0-9]{1,4}', normalize(label[0].text)) and label[1].x0 - label[0].x1 >= gap
                and AGE.match(normalize(text(label[1:]))) and not AGE_WORD.match(normalize(text(label[1:])))):
            code, name = normalize(label[0].text), normalize(text(label[1:]))
        raw_text = text(label).strip()
        if code is None and numbers is not None and (held := numbers.module.split(raw_text, numbers.value)) is not None:
            code, name = normalize(held[0]), normalize(held[1])
        project = code is None and projects is not None and (held := (
            projects.module.split_words(label) if hasattr(projects.module, 'split_words') else projects.module.split(raw_text))) is not None
        if project:
            code, name = held[0], normalize(held[1])
        if code is not None and len(name) > 1 and re.match(r'[０-９]{3,}', raw_text):
            first = runs(label)
            if not first or normalize(text(first[0])).strip('()（）[.．') != code:
                code, name = None, line_text
        if (code is not None and (bracketed := document_quirk('bracketed_numbers')) is not None
                and (held := bracketed.module.split(line_text)) is not None):
            code, name = held
        if code is not None and (full := document_quirk('full_width_names')) is not None and full.module.names(raw_text):
            code, name = None, line_text
        if (code is not None and not name and not money and entries and entries[-1][3]
                and (wraps := document_quirk('bracketed_number_wraps')) is not None and wraps.module.wraps(raw_text)):
            code, name = None, line_text
        script = re.match(r'([0-9]+)(?=[０-９])', raw_text)
        if stops is not None and (stopped := stops.module.split(raw_text)) is not None:
            code, name = stopped[0], normalize(stopped[1])
            script = None
        if script and long_numbers is not None and long_numbers.module.too_long(script.group(1)):
            script = None
        if script and label and re.fullmatch(r'[0-9]+[０-９]+', label[0].text) and (
                len(label) == 1 or label[1].x0 - label[0].x1 >= 2):
            script = None
        if script and margins is not None and margins & set(_margins(label)):
            code, name = script.group(1), normalize(raw_text[len(script.group(1)):])
        if (not script and len(label) > 1 and margins is not None and margins & set(_margins(label))
                and re.fullmatch(r'[0-9]{1,4}', normalize(label[0].text)) and re.match(r'[0-9０-９]', label[1].text)
                and label[1].x0 - label[0].x1 >= 2):
            code, name, script = normalize(label[0].text), normalize(text(label[1:])), True
        if (code is not None and not project and margins is not None and not margins & set(_margins(label))
                and not (numbers is not None and numbers.module.numbered(raw_text, numbers.value))
                and not (name_line is not None and name_line.module.numbered(raw_text))):
            code, name = None, line_text
        if code is None and label and margins is not None and margins & set(_margins(label)):
            year = YEAR_LED.match(line_text)
            if year:
                code, name = year.group(1), line_text[len(year.group(1)):]
        spaced = (len(label) > 1 and re.fullmatch(r'[0-9]{1,4}', normalize(label[0].text)) is not None
                  and label[1].x0 - label[0].x1 >= gap)
        if (code is not None and not project and COUNTED.match(line_text) and not YEAR_LED.match(line_text) and not script
                and not spaced):
            code, name = None, line_text
        if code is not None and not name and money:
            code, name = None, line_text
        if (code is not None and not name and not money and under_name is not None
                and under_name.module.amount(group, label, line_text, entries[-1] if entries else None)):
            label, money, code, name = [], [label], None, ''
        if code is not None and re.match(r'[0-9]{1,3}(?:,[0-9]{3})+', line_text):
            code, name = None, line_text
        if (code is not None and entries and not entries[-1][1] and entries[-1][0]
                and (counts := document_quirk('bracketed_counts')) is not None
                and counts.module.ends_name(line_text, entries[-1][0])):
            code, name = None, line_text
        entries.append((label, money, code, name))
    return entries


def priced_row(logical: Logical, item: Item) -> bool:
    centres = [sum((g.y0 + g.y1) / 2 for g in line) / len(line) for line in item.lines]
    return any(band.kind == 'amount' and band.header and is_amount_kind(band.header[-1])
               and any(is_amount(word.text) and any(abs((word.y0 + word.y1) / 2 - centre) <= 2.0
                                                    for centre in centres)
                       for word in band.words)
               for band in logical.bands)


def same_amount_cell(logical: Logical, previous: Item, item: Item) -> bool:
    return all(_cell(band, (previous.y0 + previous.y1) / 2) == _cell(band, (item.y0 + item.y1) / 2)
               for band in logical.bands if band.kind == 'amount')


def stacked_under(logical: Logical, previous: Item, item: Item) -> bool:
    height = max(g.y1 - g.y0 for g in item.glyphs)
    middle = (item.y0 + item.y1) / 2
    own, above = (middle - height / 2, middle + height / 2), (previous.y0 - height, previous.y0 + height)

    def centre(line: list[Glyph]) -> float:
        return (line[0].y0 + line[0].y1) / 2

    def kinds(band: Band, line: list[Glyph]) -> set[str]:
        found = (kind_heading(normalize(g.text), band.header[-1]) for g in line if not is_amount(g.text))
        return {kind for kind in found if kind is not None}

    def rows(band: Band, lo: float, hi: float) -> list[list[Glyph]]:
        return [line for line in lines(band.words) if lo <= centre(line) <= hi and any(is_amount(g.text) for g in line)]

    def stacked(band: Band) -> bool:
        return bool(band.rows) and any(
            kinds(band, low) and abs(centre(low) - centre(high)) > height / 2
            and _cell(band, centre(low)) == _cell(band, centre(high)) and not kinds(band, low) & kinds(band, high)
            for low in rows(band, *own) for high in rows(band, *above))

    bands = [band for band in logical.bands if band.kind == 'amount' and rows(band, *own)]
    return bool(bands) and all(stacked(band) for band in bands)


def round_heading(line: list[Glyph]) -> list[Glyph]:
    for end in range(1, len(line) + 1):
        if SUPPLEMENT_ROUND.fullmatch(normalize(text(line[:end]))):
            return line[:end]
    return []


def stacked_heading(line: list[Glyph]) -> list[Glyph]:
    for end in range(len(line), 0, -1):
        if STACKED_KIND.fullmatch(normalize(text(line[:end]))) and any(
                is_amount(g.text) for g in line[end:]):
            return line[:end]
    return []


def amount_kind_heading(line: list[Glyph]) -> list[Glyph]:
    for end in range(len(line), 0, -1):
        label = normalize(text(line[:end]))
        bare = unparen(label)
        if (is_amount_kind(label) or (bare is not None and is_amount_kind(bare))) and any(
                is_amount(g.text) for g in line[end:]):
            return line[:end]
    return []


def _signed_amounts(words: list[Glyph]) -> list[Glyph]:
    numbers = [w for w in words if is_amount(w.text) and not w.text.startswith(('△', '▲'))]
    joined: dict[int, Glyph] = {}
    taken: set[int] = set()
    for sign in (w for w in words if w.text in ('△', '▲')):
        near = [n for n in numbers if 0 <= n.x0 - sign.x1 <= .8 * (n.y1 - n.y0) and id(n) not in taken
                and sign.y0 - .5 * (n.y1 - n.y0) <= (n.y0 + n.y1) / 2 <= sign.y0 + 1.5 * (n.y1 - n.y0)]
        if len(near) == 1:
            n = near[0]
            taken.add(id(n))
            joined[id(sign)] = Glyph(sign.text + n.text, sign.x0, n.y0, n.x1, n.y1, n.page, n.offset)
    gone = {id(n) for n in numbers if id(n) in taken}
    return [joined.get(id(w), w) for w in words if id(w) not in gone]


@dataclass
class PricedRows:
    rows: list[tuple[bool, float, bool]] = field(default_factory=list)
    end: float = 0
    edge: float | None = None
    starts: list[tuple[float, float]] = field(default_factory=list)
    beside: dict[int, list[float]] = field(default_factory=lambda: defaultdict(list))

    def opens_beside(self, label: list[Glyph]) -> bool:
        height = label[0].y1 - label[0].y0
        return any(abs(label[0].y0 - y0) <= .6 * height for y0 in self.beside.get(label[0].page, ()))

    def known_edge(self, start: float) -> bool:
        return any(abs(x0 - start) <= 1.5 for x0, _ in self.starts)

    def edge_from(self, start: float) -> float:
        return next((edge for x0, edge in self.starts if abs(x0 - start) <= 1.5), self.edge or self.end)

    def reaches(self, line: list[Glyph], slack: float, start: float | None = None) -> bool:
        return max(g.x1 for g in line) >= self.edge_from(line[0].x0 if start is None else start) - slack * max(g.y1 - g.y0 for g in line)

    def prices_each_line(self, offset: float) -> bool:
        alike = [priced for coded, at, priced in self.rows if not coded and abs(at - offset) <= 3]
        return sum(alike) >= 20 and sum(alike) >= .9 * len(alike)

    def fills(self, line: list[Glyph]) -> bool:
        return max(g.x1 for g in line) >= self.end - 2 * (line[0].y1 - line[0].y0)

    def expects_amount(self, item: Item) -> bool:
        first, last = item.lines[0][0], item.lines[-1]
        height = first.y1 - first.y0
        alike = [priced for coded, offset, priced in self.rows
                 if coded == (item.code is not None) and abs(offset - (first.x0 - item.group.x0)) <= max(3, .5 * height)]
        return (len(alike) >= 5 and sum(alike) >= .8 * len(alike)
                and (item.code is not None or self.fills(last)))

    def follows(self, item: Item, label: list[Glyph]) -> bool:
        last = item.lines[-1]
        return (label[0].page == last[0].page and not item.amounts
                and 0 < label[0].y0 - last[0].y0 <= 2 * max(g.y1 - g.y0 for g in last))

    def wraps(self, item: Item | None, label: list[Glyph], money: list[list[Glyph]], code: str | None, slack: float) -> bool:
        shown = normalize(text(label))
        if (item is None or not item.lines or item.decided or code is not None or not label or not money
                or OPENS_ITEM.match(shown) or shown.startswith('・') and not unclosed(item.name) or FUNDING_NOTE.match(shown)
                or ABOLISHED.fullmatch(shown) or TRANSFER.search(item.name + shown) or SETSU_NAME.fullmatch(item.name)
                or item.code is None and ends_a_name(item.name)):
            return False
        last = item.lines[-1][0]
        slack += (last.y1 - last.y0) * (1 if item.code is not None or unclosed(item.name) else .5) + (3 if item.code is not None else 0)
        return (self.follows(item, label)
                and item.lines[0][0].x0 - 3 <= label[0].x0 <= max(item.indent, _name_start(item)) + slack
                and (item.code is not None and BRACKETED.fullmatch(shown) is not None or self.expects_amount(item)))

    def runs_over(self, item: Item | None, label: list[Glyph], money: list[list[Glyph]], code: str | None, rest: list[tuple]) -> bool:
        if item is None or not item.amounts or item.kinds or item.decided or not item.lines or not label or money or code is not None \
                or not unclosed(item.name) and not UNFINISHED.search(item.name) and self.opens_name(label, rest):
            return False
        shown, last, first = normalize(text(label)), item.lines[-1], item.lines[0][0].x0
        height = max(g.y1 - g.y0 for g in last)
        hanging = 2 * height if LEADING_MARK.match(normalize(text(item.lines[0]))) else height + 3
        narrow = self.edge_from(first) < (self.edge or self.end) - height
        if (label[0].page != last[0].page or not -.3 * height <= label[0].y0 - last[0].y1 <= 1.1 * height
                or not first - 3 <= label[0].x0 <= max(item.indent, _name_start(item)) + hanging
                or not runs_on_below(item.name, shown) or ends_above(item.name, shown, narrow)
                or spread_out(label) or self.opens_beside(label) and names_another(item.name, shown)):
            return False
        if UNFINISHED.search(item.name) or max(g.x1 for g in last) - last[0].x0 >= 7.5 * height and self.reaches(last, 1.2, first):
            return True
        every_line_priced = item.code is None and abs(label[0].x0 - first) <= 3 and self.prices_each_line(first - item.group.x0)
        return wants_tail(item.name, shown) and (every_line_priced or LONE_TAIL.fullmatch(shown) is not None)

    def opens_name(self, label: list[Glyph], rest: list[tuple]) -> bool:
        height, start, above = label[0].y1 - label[0].y0, label[0].x0, None
        if normalize(text(label))[:1] in 'をるんっゃゅょぁぃぅぇぉー、。':
            return False
        half = not self.known_edge(start) and 1.9 * (max(g.x1 for g in label) - start) >= self.edge_from(start) - start
        if rest and rest[0][0] and not self.reaches(label, 2) and not half:
            return False
        for below, money, code in (entry[:3] for entry in rest):
            if code is not None:
                return False
            if not below:
                return bool(money)
            if not -height <= below[0].x0 - label[0].x0 <= 2.5 * height or above is not None and not self.reaches(above, 2):
                return False
            if money:
                return True
            above = below
        return False


NAMED_DEPARTMENT = re.compile(r'[(（](?:[^()（）]*(?:部|課|局|室|係)|翌年度[^()（）]*)[)）]$')
SAID_OF_NAME = re.compile(r'^(?:参照|給付件数|件数|完了予定|所在地)|対象.*[0-9]|[0-9]回|、.*、|を計上$|[0-9](?:地区|校|か所|箇所|所|件|種目|日|商店会|㎡|m2)$')
ENDS_PAID = re.compile(r'(?:費|料|(?:(?<![基資])|(?<=出資))金|税|報酬|謝礼)(?:[(（][^()（）]*[)）])?$')
ENDS_WORK = re.compile(r'(?:事業|業務|工事|助成|補助)(?:[(（][^()（）]*[)）])?$')
UNFINISHED = re.compile(r'(?:及び|並びに|、)$')
PAID_TAIL = re.compile(r'(?:料|金|費|酬)$')


BARE_MONEY = re.compile(
    r'(?:業務|事業|工事|設計|監理|測量|調査|点検|管理|指定|支援|運営|助成|補助|負担|交付|分担|返還|繰出|借上|使用|利用|手数|委託|経|県|都|国|市|費)*(?:料|金|費|等)?(?:[(（].*)?')


def names_another(name: str, shown: str) -> bool:
    whole = name.endswith('委託') or ENDS_PAID.search(name) is not None or ENDS_WORK.search(name) is not None
    return whole and BARE_MONEY.fullmatch(shown) is None


def spread_out(label: list[Glyph]) -> bool:
    return len(label) > 1 and all(len(glyph.text) == 1 for glyph in label) and all(right.x0 - left.x1 > left.y1 - left.y0 for left, right in zip(label, label[1:]))


def ends_above(name: str, shown: str, narrow: bool) -> bool:
    if len(shown) <= 3:
        return False
    if name.endswith('費') and shown.endswith('費') and len(shown) >= 8:
        return True
    return (ENDS_PAID.search(name) is not None and (narrow or PAID_TAIL.search(shown) is None)
            or ENDS_WORK.search(name) is not None and PAID_TAIL.search(shown) is None)


def wants_tail(name: str, shown: str) -> bool:
    return len(name) >= 5 and ENDS_PAID.search(name) is None and (PAID_TAIL.search(shown) is not None or shown.endswith('事業'))


def runs_on_below(name: str, shown: str) -> bool:
    if shown == name or NAMED_DEPARTMENT.search(name) or name.endswith(('へ', 'から', ']', '】', '〕')):
        return False
    if (OPENS_ITEM.match(shown) or shown[:1] in '・(（[［【〔《' or shown.endswith(('内訳', '科目存置'))
            or not unclosed(name) and not UNFINISHED.search(name) and SAID_OF_NAME.search(shown)
            or FUNDING_NOTE.match(shown) or FORMULA.search(shown) or TOTAL.search(shown) or HEAD_COUNT_LINE.search(shown)
            or TRANSFER.search(name + shown) or TRANSFER.search(shown)):
        return False
    return not any(SETSU_NAME.fullmatch(shape) for shape in (name.replace('・', '、'), name[:-1]))


def join_heads_above_codes(found: list[Item]) -> list[Item]:
    joined: list[Item] = []
    for item in found:
        above, lines_ = joined[-1] if joined else None, item.lines
        if (above is None or item.code is None or len(lines_) < 2 or not lines_[0] or not lines_[1] or not above.lines
                or not all(g.text.rstrip('.．').isdigit() for g in lines_[0]) or above.amounts and above.code is None
                or above.role != 'node' or item.role != 'node'):
            joined.append(item)
            continue
        code, below, head = lines_[0][0], lines_[1][0], max(above.lines, key=lambda line: line[0].y0)
        height, shown = below.y1 - below.y0, normalize(text(head))
        rise, drop = code.y0 + code.y1 - head[0].y0 - head[0].y1, below.y0 + below.y1 - code.y0 - code.y1
        if (code.page == head[0].page and rise > 0 and drop > 0 and abs(rise - drop) <= 1.2 * height and rise + drop <= 4 * height
                and abs(head[0].x0 - below.x0) <= 3 and above.name.endswith(shown) and (above.code is None or above.name != shown)):
            item.lines, item.name, item.indent = [lines_[0], head, *lines_[1:]], shown + item.name, head[0].x0
            above.lines, above.name = [line for line in above.lines if line is not head], above.name[:-len(shown)]
            if not above.lines:
                joined.pop()
        joined.append(item)
    return joined


def join_codeless_tails(found: list[Item], priced: set[int]) -> list[Item]:
    joined: list[Item] = []
    for item, below_item in zip(found, [*found[1:], None]):
        above = joined[-1] if joined else None
        if (above is None or above.code is not None or item.code is not None or id(above) not in priced or id(item) in priced
                or item.amounts or not above.lines or not item.lines or above.page != item.page or above.level == -1
                or not runs_on_below(above.name, item.name)):
            joined.append(item)
            continue
        first, last, below = above.lines[0][0], above.lines[-1], item.lines[0][0]
        height = last[0].y1 - last[0].y0
        edge = max(g.x1 for other in found if other.lines and abs(other.lines[0][0].x0 - first.x0) <= 2 * height for g in other.glyphs)
        opens = (below_item is not None and below_item.code is None and id(below_item) in priced and above.name.endswith(('費', '金', '料', '税', '入'))
                 and max(g.x1 for g in item.lines[-1]) - below.x0 > .6 * (edge - below.x0))
        if (not opens and max(g.x1 for g in last) >= edge - 1.5 * height and -.5 * height <= below.y0 - last[0].y1 <= .8 * height
                and -3 <= below.x0 - first.x0 <= 2 * height):
            above.lines += item.lines
            above.name += item.name
            continue
        joined.append(item)
    return joined


def turns_page(above: Item, tail: Item, beside: list[Item]) -> bool:
    if (above.role != 'node' or tail.role not in ('node', 'note') or tail.code not in (None, above.code)
            or not 0 < tail.page - above.page <= 2 or tail.amounts and above.amounts
            or not -6 <= tail.lines[0][0].x0 - above.lines[0][0].x0 <= 4 * line_height(tail) or not runs_on_below(above.name, tail.name)):
        return False
    if LONE_TAIL.fullmatch(tail.name):
        return wants_tail(above.name, tail.name)
    edge = max(g.x1 for item in beside for g in item.glyphs)
    return (above.code is not None and tail.code is None and not tail.amounts and len(tail.name) <= 24
            and max(g.x1 for g in above.lines[-1]) >= edge - 1.2 * line_height(tail)
            and wants_tail(above.name, tail.name))


def join_page_tails(all_items: list[tuple]) -> None:
    last: dict[str, tuple[Item, list[Item]]] = {}
    for _, ordered, found in all_items:
        for axis in dict.fromkeys(group.axis for group in ordered):
            on_page = sorted((item for group in ordered if group.axis == axis for item in found[id(group)]
                              if item.lines and item.lines[0] and item.name not in ('円', '千円')), key=lambda item: item.anchor)
            if axis in last and on_page and turns_page(last[axis][0], on_page[0], last[axis][1]):
                above, tail = last[axis][0], on_page.pop(0)
                above.name += tail.name
                above.amounts += tail.amounts
                for key, listed in found.items():
                    found[key] = [item for item in listed if item is not tail]
            if on_page:
                last[axis] = on_page[-1], on_page


def heads_list(following, start: float, child: float) -> bool:
    last = True
    for label, money, code in following:
        if not label:
            continue
        last = False
        if code is None and money and abs(label[0].x0 - child) <= 3:
            return True
        if label[0].x0 <= start + 3:
            return False
    return last


def amount_below(item: Item | None, label: list[Glyph], following: tuple | None) -> list[list[Glyph]]:
    if item is None or item.code is None or not label or following is None:
        return []
    below, money, code, _ = following
    first = below[0] if below else money[0][0]
    return money if (code is None and first.page == label[0].page and (not below or abs(first.x0 - label[0].x0) <= 3)
                     and 0 < first.y0 - label[0].y0 <= 2 * (label[0].y1 - label[0].y0)) else []


def full_starts(rows: list[tuple[float, float, str]]) -> list[tuple[float, float]]:
    starts: list[tuple[float, list[tuple[float, str]]]] = []
    for x0, x1, name in sorted(rows):
        if not starts or x0 - starts[-1][0] > 1.5:
            starts.append((x0, []))
        starts[-1][1].append((x1, name))
    found = [(x0, max(x1 for x1, _ in names), names) for x0, names in starts]
    return [(x0, end) for x0, end, names in found if len({name for x1, name in names if end - x1 <= 1.5}) >= 3]


def priced_rows(logicals: list[Logical], layout: dict | None = None) -> dict[str, PricedRows]:
    found: dict[str, PricedRows] = defaultdict(PricedRows)
    printed: list[tuple[Group, list[tuple[list[Glyph], list[list[Glyph]], str | None]]]] = []
    for logical in logicals:
        for group in column_groups(logical):
            if group.subject:
                continue
            settings = (layout or {}).get(group.axis) or {}
            rows = []
            for line in lines([w for band in group.bands for w in band.words]):
                label, money = _split_line(line, bool(settings.get('amount_brackets')), bool(settings.get('bare_amounts')))
                if not UNIT_CELL.match(normalize(text(label))):
                    rows.append((label, money, _split_code(normalize(text(label)), dai=False)[0]))
            printed.append((group, rows))
            found[group.axis].end = max([found[group.axis].end, *(max(g.x1 for g in label) for label, money, _ in rows if label and money)])
    for group, rows in printed:
        opened = [label[0] for label, _, code in rows if label and code is not None]
        for axis, column in found.items():
            if axis != group.axis:
                for first in opened:
                    column.beside[first.page].append(first.y0)
    for axis, column in found.items():
        rows = [(label, money) for group, listed in printed if group.axis == axis for label, money, _ in listed if label and money]
        amount_ends = Counter(round(money[-1][-1].x1) for _, money in rows)
        reached = sorted((x1 for x1 in (max(g.x1 for g in label) for label, _ in rows)
                          if max(amount_ends[round(x1) + near] for near in (-1, 0, 1)) < 3), reverse=True)
        column.edge = next((x1 for x1, _, other in zip(reached, reached[1:], reached[2:]) if x1 - other <= 1.5), None)
        column.starts = full_starts([(label[0].x0, max(g.x1 for g in label), normalize(text(label))) for label, _ in rows])
    for group, rows in printed:
        for index, (label, money, code) in enumerate(rows):
            if not label or BRACKETED.fullmatch(normalize(text(label))):
                continue
            below = rows[index + 1] if index + 1 < len(rows) else None
            if below is not None and not money and below[1] and below[2] is None:
                if not below[0]:
                    money = below[1]
                elif code is not None and (found[group.axis].fills(label) or not heads_list(rows[index + 2:], label[0].x0, below[0][0].x0)):
                    continue
            found[group.axis].rows.append((code is not None, label[0].x0 - group.x0, bool(money)))
    return found


def line_limits(logicals: list[Logical]) -> dict[str, float]:
    ends: dict[str, list[float]] = defaultdict(list)
    for logical in logicals:
        for group in column_groups(logical):
            if group.subject:
                continue
            for line in lines([w for band in group.bands for w in band.words]):
                label, money = _split_line(line)
                if label and not UNIT_CELL.match(normalize(text(label))):
                    ends[group.axis].append(max(g.x1 for g in label))
    if any(logical.ocr for logical in logicals):
        from ingestion.generic.scan import dense_limit
        return {axis: dense_limit(values) for axis, values in ends.items()}
    return {axis: max(values) for axis, values in ends.items()}


def text_edges(logicals: list[Logical]) -> dict[str, float]:
    ends: dict[str, list[float]] = defaultdict(list)
    for logical in logicals:
        for group in column_groups(logical):
            if group.subject:
                continue
            for line in lines([w for band in group.bands for w in band.words]):
                label, money = _split_line(line)
                if label and not UNIT_CELL.match(normalize(text(label))) \
                        and not DEPARTMENT_LINE.match(normalize(text(label))):
                    ends[group.axis].append(max(g.x1 for g in label))
    edges = {}
    for axis, values in ends.items():
        counts = Counter(round(value) for value in values)
        top = max(counts.values())
        edge = max(value for value in counts if counts[value] == top)
        edges[axis] = max(v for v in values if round(v) == edge)
    return edges


def items(group: Group, header: str, margins: set[int] | None = None,
          roles: dict[int, str] | None = None, limit: float | None = None, ocr: bool = False,
          amount_brackets: bool = False, settings: dict | None = None, joined_codes: bool = False,
          column_amounts: list[Glyph] | None = None, priced: PricedRows | None = None,
          edge: float | None = None) -> list[Item]:
    numbers = quirk(settings, 'full_width_numbers')
    entries = entries_of(group, margins, amount_brackets, bool((settings or {}).get('bare_amounts')),
                         numbers, quirk(settings, 'long_numbers'), quirk(settings, 'glued_number_stops'),
                         quirk(settings, 'name_line'),
                         quirk(settings, 'glued_project_codes') or quirk(settings, 'spaced_project_codes'),
                         quirk(settings, 'unit_marked'), quirk(settings, 'amount_under_name'))
    settings = settings or {}
    if (shares := quirk(settings, 'department_amounts')) is not None:
        for index, (label, money, code, name) in enumerate(entries):
            if label and not money and code is None and (found := shares.module.split(label, _cut)) is not None:
                entries[index] = (found[0], [found[1]], None, normalize(text(found[0])))
    if (wrapped := quirk(settings, 'wrapped_departments')) is not None:
        entries, origin = wrapped.module.join(entries)
        if roles is not None:
            roles = {new: roles[old] for new, old in enumerate(origin) if old in roles}
    if (tabled := quirk(settings, 'labels_over_amounts')) is not None:
        kept = {id(entries[i]): role for i, role in (roles or {}).items() if i < len(entries)}
        entries, tabled_notes = tabled.module.split(entries, [w for band in group.bands for w in band.words])
        roles = {i: kept[id(entry)] for i, entry in enumerate(entries) if id(entry) in kept}
        roles.update({i: 'note' for i in tabled_notes})

    flush = quirk(settings, 'flush_right_numbers')

    def measure(item, label, code) -> None:
        _measure(item, label, code, ocr or joined_codes, stops)
        if numbers is not None and code is not None and (start := numbers.module.name_start(label, numbers.value)) is not None:
            item.indent = start
        if flush is not None and code is not None and (start := flush.module.name_start(label)) is not None:
            item.indent = start
    kind_names = quirk(settings, 'names_end_with_kind_words')
    remainder = quirk(settings, 'bracketed_remainder')
    department = quirk(settings, 'department_line')
    short_wrapped = quirk(settings, 'short_wrapped_names')
    edge_quirk = quirk(settings, 'wrap_reaches_edge')
    tails = quirk(settings, 'bracket_tails')
    bracketed_subjects = document_quirk('bracketed_subjects')
    bracket_heading = quirk(settings, 'bracket_heading_amount_below')
    headings = quirk(settings, 'headings')
    glued = quirk(settings, 'glued_numbers')
    stops = quirk(settings, 'glued_number_stops')
    name_column = quirk(settings, 'name_column')
    transfers = document_quirk('account_code_transfers')
    code_line = quirk(settings, 'department_below')
    amount_first = quirk(settings, 'amount_first_wraps')
    above = quirk(settings, 'department_above')
    opened_department: tuple[str | None] | None = None
    coded = quirk(settings, 'coded_department_line')
    opened_project: tuple[str, str, list[Glyph]] | None = None
    last_at: dict[int, int] = {}
    for index, (label, money, code, name) in enumerate(entries):
        raw = normalize(text(label)) if label else ''
        run = re.match(r'[0-9]+', raw)
        slot = round(label[0].x0 / 6) if label else None
        previous_code = max((last_at[s] for s in (slot - 1, slot, slot + 1) if s in last_at), default=None) if label else None
        if (run and len(run.group()) >= 2 and COUNTED.match(raw) and previous_code is not None
                and (margins is None or margins & set(_margins(label)) or code is not None)):
            digits = run.group()
            for cut in range(1, len(digits)):
                if int(digits[:cut]) == previous_code + 1 and digits[cut] != '0':
                    entries[index] = (label, money, digits[:cut], raw[cut:])
                    code = digits[:cut]
                    break
        if (code is None and run and (int(run.group()) == 1 or previous_code is not None and int(run.group()) == previous_code + 1)
                and COUNTED.match(raw) and document_quirk('next_number_counts') is not None):
            entries[index] = (label, money, run.group(), raw[len(run.group()):])
            code = run.group()
        if (code is not None and label and (previous_code is None or int(code) != previous_code + 1)
                and (ONLY_COUNT.match(raw)
                     or any((counts := document_quirk(name)) is not None and counts.module.counted(normalize(label[0].text), raw)
                            for name in ('counted_cities', 'counted_rates')))):
            entries[index] = (label, money, None, raw)
            code = None
        if glued is not None and (held := glued.module.number(raw, glued.value)) is not None:
            entries[index] = (label, money, held, raw[len(held):])
            code = held
        if code is not None and (legal := quirk(settings, 'legal_setsu_codes')) is not None \
                and (held := legal.module.number(code, name or '')) != code:
            entries[index] = (label, money, held, name)
            code = held
        if label and code is not None and code.isdigit():
            last_at[slot] = int(code)
    parting = quirk(settings, 'amounts_beside_names')
    ending = quirk(settings, 'amount_ends_name')
    beside = (lambda line: parting.module.beside(column_amounts, line)) if parting is not None else (lambda line: frozenset())
    result: list[Item] = []
    band_of = lambda g: next(b for b in group.bands if b.x0 <= (g.x0 + g.x1) / 2 <= b.x1 or b is group.bands[-1])
    def _same_cell(upper: Glyph, lower: Glyph, money) -> bool:
        struck = lambda r: not money and any(.12 < (r - g.y0) / max(g.y1 - g.y0, 1) < .88 for g in (upper, lower))
        return (_union_cell(band_of(upper), (upper.y0 + upper.y1) / 2, struck) == _union_cell(band_of(lower), lower.y0, struck))

    def _union_cell(band: Band, y: float, struck=lambda r: False) -> tuple[float, float]:
        rows = sorted({r for b in group.bands if b.x0 <= band.x1 and b.x1 >= band.x0 for r in b.rows if not struck(r)})
        above = [r for r in rows if r <= y + .5]
        below = [r for r in rows if r > y + .5]
        return (above[-1] if above else band.body_top,
                below[0] if below else band.body_bottom)

    cells: dict[tuple, list[int]] = defaultdict(list)
    for index, (label, money, code, name) in enumerate(entries):
        anchor = label[0] if label else money[0][0]
        y = (anchor.y0 + anchor.y1) / 2
        cells[_union_cell(band_of(anchor), y)].append(index)
    marks = tuple((settings or {}).get('marks') or ())
    breaks = quirk(settings, 'blank_line_breaks') or document_quirk('blank_line_breaks')

    def wraps(index: int, ix: list[int]) -> bool:
        code = next(i for i in ix if entries[i][2] is not None)
        label = entries[code][0]
        if not label:
            return True
        raw = normalize(''.join(g.text for g in label))
        found = CODE.match(raw) or DAI_CODE.match(raw)
        start, consumed, name_start = label[0].x0, 0, label[-1].x1
        for glyph in label:
            if found and consumed + len(glyph.text) > found.end():
                inside = glyph.text[:found.end() - consumed]
                height = glyph.y1 - glyph.y0
                name_start = glyph.x0 + sum(height / 2 if c.isascii() else height for c in inside)
                break
            consumed += len(glyph.text)
        ordered = sorted(ix)
        slack = 3 + (name_column.module.slack(label) if name_column is not None else 0)
        for position, i in enumerate(ordered):
            before = entries[ordered[position - 1]][0] if position else None
            if ending is not None and before and entries[i][0] \
                    and ending.module.ends(column_amounts, Item(group, before[0].page, [before], None, '', 0), entries[i][0], limit):
                return False
            if entries[i][2] is not None or not entries[i][0]:
                continue
            if not start - 3 <= entries[i][0][0].x0 <= name_start + slack:
                return False
            following = entries[ordered[position + 1]][0] if i < code else None
            if i == 0 and following and breaks is not None and breaks.module.apart(entries[i][0], following):
                return False
            if ABOLISHED.fullmatch(normalize(text(entries[i][0]))):
                return False
            if any(entries[i][0][0].text.startswith(mark) for mark in marks):
                return False
            if entries[i][1] and position and limit is not None:
                before = entries[ordered[position - 1]][0]
                if before and max(g.x1 for g in before) < limit - 4 * (before[0].y1 - before[0].y0):
                    return False
        return True

    single = {i: tuple(ix) for ix in cells.values()
              if sum(entries[i][2] is not None for i in ix) == 1 and len(ix) > 1
              and sum(bool(entries[i][1]) for i in ix) <= 1 and len({beside(entries[i][0]) for i in ix} - {frozenset()}) <= 1
              and wraps(0, ix) for i in ix}
    if 0 in single and quirk(settings, 'name_tails_over_pages') is not None:
        leading = set()
        for i in sorted(single[0]):
            if entries[i][2] is not None or entries[i][1]:
                break
            leading.add(i)
        rest = tuple(i for i in single[0] if i not in leading)
        for i in single[0]:
            single.pop(i, None)
        if len(rest) > 1:
            single.update({i: rest for i in rest})
    repeated_headings: set[int] = set()
    if (repeated := quirk(settings, 'heading_repeated_over_code')
            or quirk(settings, 'repeated_subject_headings')) is not None:
        repeated_headings = repeated.module.split(entries, single)
    if name_column is not None:
        name_column.module.attach(entries, single, repeated_headings, name_column.value)
    done: set[int] = set()
    for index, (label, money, code, name) in enumerate(entries):
        if index in done:
            continue
        if index in single:
            members = single[index]
            done.update(members)
            code_index = next(i for i in members if entries[i][2] is not None)
            while (result and members[0] != code_index and not entries[members[0]][1] and entries[members[0]][0]
                   and re.fullmatch(r'[(（][^()（）]+[)）]', normalize(text(entries[members[0]][0])))):
                result[-1].lines.append(entries[members[0]][0])
                result[-1].name += normalize(text(entries[members[0]][0]))
                members = members[1:]
            all_lines = [entries[i][0] for i in members if entries[i][0]]
            name = ''.join(entries[i][3] if i == code_index else normalize(text(entries[i][0])) for i in members)
            item = Item(group, all_lines[0][0].page, all_lines, entries[code_index][2], name, 0)
            for i in members:
                for run in entries[i][1]:
                    item.amounts.append((header, run))
            measure(item, entries[code_index][0], entries[code_index][2])
            result.append(item)
            continue
        previous = result[-1] if result else None
        if coded is not None and label and not money and (project := coded.module.opens(label)) is not None:
            opened_project = project
            continue
        if roles is not None and code is None and index in roles and label:
            role = roles[index]
            label_text = normalize(text(label))
            if role in ('continuation', 'amount_kind') and previous is not None:
                previous.lines.append(label)
                if role == 'continuation':
                    previous.name += label_text
                for run in money:
                    previous.amounts.append((header if role == 'continuation' else f'{header}／{label_text}', run))
                    if role == 'amount_kind':
                        previous.kinds.append((label, run, f'{header}／{label_text}'))
                continue
            item = Item(group, label[0].page, [label], None, name, 0, decided=True)
            item.role = 'annotation' if role == 'note' else 'node'
            for run in money:
                item.amounts.append((header, run))
            _measure(item, label, None)
            result.append(item)
            continue
        whole = normalize(text(line_of(label, money)))
        bracketed_subject = (group.subject and bracketed_subjects is not None and bool(label)
                             and bracketed_subjects.module.marked(label))
        if (above is not None and code is None and label and not money
                and (opened := above.module.opens(entries, index, whole, previous)) is not None):
            opened_department = opened
            continue
        if (previous is not None and code is None and whole[:1] in '(（' and whole[-1:] in ')）'
                and not (amount_brackets and money) and not whole.startswith(note_prefixes(settings))
                and not (bracket_heading is not None and not money and bracket_heading.module.heads(entries, index))
                and not bracketed_subject
                and not ABOLISHED.fullmatch(whole)):
            previous.lines.append(label + [g for run in money for g in run])
            previous.name += whole
            continue
        label_text = normalize(text(label))
        if label and code_line is not None and code_line.module.attach(previous, label, money, label_text):
            continue
        if (previous is not None and label and not money and previous.code is None and previous.amounts
                and transfers is not None and transfers.module.below(previous, label_text)):
            previous.lines.append(label)
            previous.name += label_text
            continue
        if (amount_first is not None and amount_first.module.continues(
                previous, label, money, code, entries[index + 1][0] if index + 1 < len(entries) else None,
                amount_first.value)):
            previous.lines.append(label)
            previous.name += label_text
            continue
        if priced is not None and edge_quirk is None and not beside(label) and priced.runs_over(
                previous, label, money, code, entries[index + 1:index + 5]):
            previous.lines.append(label)
            previous.name += label_text
            continue
        if ocr:
            from ingestion.generic.scan import total_row
        total_row_here = ocr and total_row(label_text)
        if (edge_quirk is not None and previous is not None and code is None and money and is_amount_kind(label_text)
                and not total_row_here and not previous.amounts and previous.lines
                and not previous.name.endswith(('から', 'へ', 'より'))
                and edge_quirk.module.reaches(previous.lines[-1], edge)
                and not (kind_names is not None and kind_names.module.ends_name(previous))):
            previous.name += label_text
            for run in money:
                previous.amounts.append((header, run))
            previous.lines.append(label)
            continue
        if (previous is not None and code is None and money and is_amount_kind(label_text)
                and ((keyword := annotation_keyword(label_text)) is None or keyword == normalize(label_text))
                and not total_row_here and not previous.name.endswith(('から', 'へ', 'より'))
                and not (kind_names is not None and kind_names.module.ends_name(previous))):
            for run in money:
                previous.amounts.append((f'{header}／{label_text}', run))
                previous.kinds.append((label, run, f'{header}／{label_text}'))
            previous.lines.append(label)
            continue
        reassigned = (priced is not None and previous is not None and previous.code is not None and code is None
                      and bool(money) and CALCULATION.match(label_text) is not None and priced.follows(previous, label)
                      and priced.expects_amount(previous))
        if previous is not None and reassigned:
            previous.amounts.extend((header, run) for run in money)
            money = []
        shown = normalize(text(label)) if label else ''
        bracketed = shown[:1] in ('（', '(', '【', '[') and shown[-1:] in ('）', ')', '】', ']')
        closing = quirk(settings, 'bracket_line_closes_name')
        closed = closing is not None and previous is not None and closing.module.closes(previous)
        reaches = (previous is not None and bool(money) and bool(previous.lines) and not closed
                   and (limit is None or max(g.x1 for g in previous.lines[-1]) >= limit - 4 * (previous.lines[-1][0].y1 - previous.lines[-1][0].y0)))
        edge_reaches = (edge_quirk is not None and previous is not None and bool(previous.lines)
                        and edge_quirk.module.reaches(previous.lines[-1], edge))
        marked = bool(label) and re.match(r'[〇○●◎□■◇◆]', label[0].text) is not None
        lost = quirk(settings, 'lost_circle_marks')
        marked = marked or (lost is not None and lost.module.marked(label, previous))
        left_slack = remainder.module.slack(label) if label and remainder is not None else 3
        wrapped = (previous is not None and code is None and label and not previous.amounts and not marked
                   and not HEAD_COUNT_END.search(shown)
                   and not ABOLISHED.fullmatch(label_text)
                   and not (breaks is not None and breaks.module.apart(previous.lines[-1], label))
                   and not (ending is not None and ending.module.ends(column_amounts, previous, label, limit))
                   and not (beside(label) and any(beside(line) and not beside(line) & beside(label) for line in previous.lines))
                   and label[0].x0 >= previous.lines[0][0].x0 - left_slack
                   and not (headings is not None and headings.module.indented_under(label, previous))
                   and (not money and (edge_quirk is None or (edge_reaches and edge_quirk.module.falls_short(label, edge)))
                        or bracketed
                        or (reaches and not ends_transfer(previous.name) and (abs(label[0].x0 - previous.indent) <= 3
                                         or abs(label[0].x0 - _name_start(previous)) <= 3 + float(settings.get('name_start_slack', 0)))))
                   and _same_cell(previous.lines[-1][0], label[0], money))
        wrapped = wrapped or (previous is not None and code is None and bool(label) and bool(money) and previous.code is not None
                              and not previous.amounts and label[0].x0 >= previous.lines[0][0].x0 - left_slack
                              and closes_parts(entries, index, previous, remainder))
        wrapped = wrapped or (remainder is not None and remainder.module.overflows(
            previous, label, money, code, bracketed, limit, left_slack))
        wrapped = wrapped or (department is not None and department.module.continues(
            previous, label, money, code, left_slack))
        wrapped = wrapped or (short_wrapped is not None and short_wrapped.module.continues(previous, label, money, code))
        wrapped = wrapped or (not marked and closes_bracket(previous, label, money, code, left_slack)
                              and not beside(label)
                              and not (ending is not None and ending.module.ends(column_amounts, previous, label, limit))
                              and not (headings is not None and headings.module.indented_under(label, previous))
                              and _same_cell(previous.lines[-1][0], label[0], money))
        wrapped = wrapped or (tails is not None and tails.module.continues(
            previous, label, money, code, marked, _name_start(previous) if previous is not None and previous.lines else 0))
        wrapped = wrapped or (priced is not None and edge_quirk is None and not closed and not marked and not beside(label)
                              and priced.wraps(previous, label, money or amount_below(
                                  previous, label, entries[index + 1] if index + 1 < len(entries) else None),
                                  code, float(settings.get('name_start_slack', 0)))
                              and not (previous.code is not None and not bracketed and not unclosed(previous.name)
                                       and not priced.fills(previous.lines[-1]) and heads_list(
                                  (entry[:3] for entry in entries[index + (1 if money else 2):]), previous.lines[0][0].x0, label[0].x0))
                              and (previous.code is not None or _cell(band_of(label[0]), label[0].y0)
                                   == _cell(band_of(previous.lines[-1][0]), previous.lines[-1][0].y0))
                              and not (ending is not None and ending.module.ends(column_amounts, previous, label, limit))
                              and not (headings is not None and headings.module.indented_under(label, previous)))
        if (wrapped and money and previous is not None and not previous.amounts and previous.lines
                and all(HEAD_COUNT_END.search(normalize(text(line))) for line in previous.lines)):
            wrapped = False
        if wrapped and not reassigned and opened_department is None and opened_project is None and not bracketed_subject:
            previous.lines.append(label)
            previous.name += normalize(text(label))
            for run in money:
                previous.amounts.append((header, run))
            continue
        if not label:
            following = entries[index + 1] if index + 1 < len(entries) else None
            waiting = bool(result) and result[-1].code is None and not result[-1].amounts
            if (following is not None and not waiting and index + 1 not in done and following[0] and not following[1]
                    and following[2] is None and reads_as_note(following[3])
                    and 0 < following[0][0].y0 - money[0][0].y0 <= 1.8 * (money[0][0].y1 - money[0][0].y0)):
                done.add(index + 1)
                item = Item(group, following[0][0].page, [following[0]], None, following[3], 0)
                for run in money:
                    item.amounts.append((header, run))
                _measure(item, following[0], None)
                result.append(item)
                continue
            if result:
                for run in money:
                    result[-1].amounts.append((header, run))
            elif (settings.get('wrap') == 'amount_on_last_line' or quirk(settings, 'amount_on_next_page') is not None
                  or quirk(settings, 'amount_over_page') is not None):
                item = Item(group, money[0][0].page, [[g for run in money for g in run]], None, '', money[0][0].x0)
                for run in money:
                    item.amounts.append((header, run))
                result.append(item)
            continue
        item = Item(group, label[0].page, [label], code, name, 0)
        item.opened_department, opened_department = opened_department, None
        item.project, opened_project = opened_project, None
        for run in money:
            item.amounts.append((header, run))
        measure(item, label, code)
        result.append(item)
    group.closing_department = opened_department
    group.closing_project = opened_project
    if (starts := quirk(settings, 'line_starts')) is not None:
        starts.module.shift(result, starts.value)
    if (heads := quirk(settings, 'group_heads')) is not None:
        heads.module.mark(result, heads.value)
    if (ink := quirk(settings, 'opening_bracket_ink')) is not None:
        ink.module.shift(result)
    return result


def closes_parts(entries: list[tuple], index: int, previous: Item, right_aligned=None) -> bool:
    amount = number(normalize(text(entries[index][1][0]))) if entries[index][1] else None
    if amount is None or not entries[index][0]:
        return False
    start = previous.lines[0][0].x0
    parts: list[tuple[float, int]] = []
    for label, money, code, _ in entries[index + 1:]:
        if not label:
            continue
        if label[0].x0 <= start + 3 and (code is not None or not money):
            break
        if code is not None and money:
            shown = normalize(text(money[0]))
            value = number(shown.removeprefix('(').removesuffix(')') if right_aligned is not None else shown)
            if value is not None:
                parts.append((label[0].x0, value))
    if not parts:
        return False
    margin = min(x for x, _ in parts)
    slack = right_aligned.module.parts_slack(previous.lines[0]) if right_aligned is not None else 3
    return sum(v for x, v in parts if x <= margin + slack) == amount


def line_of(label: list[Glyph], money: list[list[Glyph]]) -> list[Glyph]:
    return sorted(label + [g for run in money for g in run], key=lambda g: g.x0)


def _name_start(item: Item) -> float:
    first = item.lines[0]
    head = normalize(first[0].text)
    if re.match(r'[〇○●◎□■◇◆・]', first[0].text):
        if len(first[0].text) == 1 and len(first) > 1:
            return first[1].x0
        return first[0].x0 + (first[0].y1 - first[0].y0)
    if len(head) >= 5 and head.isdigit():
        if len(first) > 1 and first[1].x0 - first[0].x1 < 12:
            return first[1].x0
    glued = re.match(r'[0-9０-９]{5,}', first[0].text)
    if glued and len(first[0].text) > glued.end():
        height = first[0].y1 - first[0].y0
        digits = sum(1 for c in glued.group() if c.isascii())
        return first[0].x0 + digits * height / 2 + (len(glued.group()) - digits) * height
    return item.indent


def code_length(label: list[Glyph], length: int) -> int:
    head = normalize(label[0].text)
    if len(label) > 1 and re.fullmatch(r'[0-9]{1,4}', head) and length > len(head) and label[1].x0 - label[0].x1 >= 2:
        return len(head)
    return length


def _measure(item: Item, label: list[Glyph], code: str | None, joined: bool = False, stops=None) -> None:
    first = label[0]
    if code is not None:
        consumed, offset = 0, None
        raw = ''.join(g.text for g in label)
        found = CODE.match(normalize(raw)) or DAI_CODE.match(normalize(raw))
        length = found.end() if found else 0
        length = code_length(label, length)
        for glyph in label:
            if consumed + len(glyph.text) > length:
                if stops is not None and (start := stops.module.name_start(glyph, length - consumed)) is not None:
                    offset = start
                    break
                width = (glyph.x1 - glyph.x0) / max(len(glyph.text), 1)
                if joined and any(not c.isascii() for c in glyph.text) and all(c.isascii() and c.isdigit() for c in glyph.text[:length - consumed]):
                    wide = sum(1 for c in glyph.text if not c.isascii())
                    width = (glyph.x1 - glyph.x0) / (len(glyph.text) - wide + 2 * wide) if wide else width
                offset = glyph.x0 + (length - consumed) * width
                break
            consumed += len(glyph.text)
        item.indent = offset if offset is not None else label[-1].x1
    else:
        item.indent = first.x0
    if item.group.subject:
        cx = first.x0 + 1
        for index, band in enumerate(item.group.bands):
            if band.x0 - 1 <= cx <= band.x1:
                item.level = index
        item.level = item.level if item.level is not None else len(item.group.bands) - 1
        fourth = ((WORKFLOW.get() or {}).get('hierarchy') or {}).get('subject', {}).get('fourth_level_axis')
        if item.group.mode in ('bands', 'names') and not fourth:
            head = item.group.bands[item.level].header
            item.level = next((i for i, band in enumerate(item.group.bands)
                               if band.header and head and band.header[-1] == head[-1]), item.level)
        if code is None and item.group.mode == 'bands' and (at_rule := document_quirk('unnumbered_names_at_rule')) is not None:
            item.level = at_rule.module.level(first.x0, item.group.bands, item.level, first.y1 - first.y0)


_ACCOUNT_CODE = r'[0-9]+(?:-[0-9]+){2,3}'


def transfer_note(item: Item) -> bool:
    value = normalize((item.code or '') + item.name)
    return re.fullmatch(rf'{_ACCOUNT_CODE}[へか]ら?(?:{_ACCOUNT_CODE}[へか]ら?)?', value) is not None


def transfer_side(item: Item, tail: str) -> bool:
    value = normalize((item.code or '') + item.name)
    return value.endswith(tail) and re.fullmatch(r'[0-9]+(?:-[0-9]+){2,3}', value[:-len(tail)]) is not None


def join_transfer_tails(items_: list[Item], layout: dict | None) -> list[Item]:
    result: list[Item] = []
    for item in items_:
        previous = result[-1] if result else None
        if (previous is not None and item.code is None and not item.amounts and previous.code is None
                and previous.amounts and not previous.kinds and item.lines and previous.lines
                and abs(item.lines[0][0].x0 - previous.lines[0][0].x0) <= max(2, .3 * (previous.lines[0][0].y1 - previous.lines[0][0].y0))
                and 0 < item.lines[0][0].y0 - previous.lines[-1][0].y0 <= 2.5 * (previous.lines[-1][0].y1 - previous.lines[-1][0].y0)
                and not TRANSFER.search(PAREN_TAIL.sub('', previous.name))
                and TRANSFER.search(PAREN_TAIL.sub('', previous.name + item.name))
                and not is_plain_name(layout, previous)):
            previous.name += item.name
            previous.lines += item.lines
            continue
        if (previous is not None and previous.code is not None and not previous.amounts and item.amounts
                and item.lines and previous.lines and not is_plain_name(layout, previous)
                and transfer_side(previous, 'から') and transfer_side(item, 'へ')
                and abs(item.lines[0][0].x0 - previous.lines[0][0].x0) <= 2
                and 0 < item.lines[0][0].y0 - previous.lines[-1][0].y0 <= 2.5 * (previous.lines[-1][0].y1 - previous.lines[-1][0].y0)):
            previous.name = previous.code + previous.name + (item.code or '') + item.name
            previous.code = None
            previous.lines += item.lines
            previous.amounts += item.amounts
            previous.kinds += item.kinds
            continue
        if (previous is not None and previous.code is not None and not previous.amounts and item.code is None
                and item.amounts and item.lines and previous.lines and not is_plain_name(layout, previous)
                and (above := document_quirk('transfer_account_above')) is not None and above.module.joins(previous, item)):
            previous.name = previous.code + previous.name + item.name
            previous.code = None
            previous.lines += item.lines
            previous.amounts += item.amounts
            previous.kinds += item.kinds
            continue
        result.append(item)
    return result


def note_prefixes(settings: dict) -> tuple[str, ...]:
    return tuple(normalize(prefix) for prefix in [*settings.get('notes', []), *settings.get('note_kinds', {}),
                                                  *settings.get('note_runs', {})])


def is_plain_name(layout: dict | None, item: Item) -> bool:
    names = (layout or {}).get(item.group.axis, {}).get('plain_names')
    return bool(names) and any(normalize(name) in normalize(item.name)
                               and kind_of(PAREN_TAIL.sub('', normalize(item.name).replace(normalize(name), ''))) is None
                               for name in names)


def heads_items(layout: dict | None, items_: list[Item], position: int) -> bool:
    headings = quirk((layout or {}).get(items_[position].group.axis), 'headings')
    return headings is not None and headings.module.heads(layout, items_, position)


def number_edges(logicals: list[Logical], pattern: str = 'bands') -> set[int]:
    edges: set[int] = set()
    for logical in logicals:
        for group in groups(logical, pattern):
            if not group.subject or group.mode == 'indent':
                continue
            for band in group.bands:
                for word in band.words:
                    found = re.match(r'[0-9]+(?=[^0-9\s]|$)', word.text)
                    if found:
                        edges.add(round(word.original[0] + len(found.group()) * (word.y1 - word.y0) / 2))
    return edges


def split_glued_numbers(words: list[Glyph], edges: set[int]) -> list[Glyph]:
    result = []
    for word in words:
        found = re.match(r'[0-9]{2,}(?=[^0-9\s])', word.text)
        if found is None:
            result.append(word)
            continue
        half = (word.y1 - word.y0) / 2
        for cut in range(1, len(found.group())):
            at = round(word.original[0] + cut * half)
            if {at - 1, at, at + 1} & edges:
                break
        else:
            result.append(word)
            continue
        middle = word.x0 + cut * half
        result += [Glyph(word.text[:cut], word.x0, word.y0, middle, word.y1, word.page, word.offset),
                   Glyph(word.text[cut:], middle, word.y0, word.x1, word.y1, word.page, word.offset)]
    return result


def subject_items(group: Group, marked=None, dropped=None) -> list[Item]:
    deepest = group.bands[-1]

    def band_index(g: Glyph) -> int:
        index = next((i for i, b in enumerate(group.bands)
                      if b.x0 <= g.x0 + min(2, (g.x1 - g.x0) / 2) <= b.x1), len(group.bands) - 1)
        y = (g.y0 + g.y1) / 2
        while index > 0 and group.bands[index].staircase and not any(
                top - 1 <= y <= bottom + 1 for top, bottom in group.bands[index].left_rules):
            index -= 1
        return index
    centre = lambda piece: sum((g.y0 + g.y1) / 2 for g in piece) / len(piece)
    cells: dict[tuple, list[list[Glyph]]] = defaultdict(list)
    order: list[tuple] = []
    for line in lines([w for band in group.bands for w in band.words]):
        cell = _cell(deepest, centre(line))
        if cell not in cells:
            order.append(cell)
        cells[cell].append(line)
    parsed: dict[tuple, tuple[list[tuple[int, list[Glyph]]], list[list[Glyph]]]] = {}
    open_cells = document_quirk('open_subject_cells')
    cell_totals: dict[tuple, list[list[Glyph]]] = {}
    for cell in order:
        tokens: list[tuple[int, list[Glyph]]] = []
        totals: list[list[Glyph]] = []
        opener = None
        names: list[list[Glyph]] = []
        for line in cells[cell]:
            pieces: list[tuple[int, list[Glyph]]] = []
            for glyph in line:
                band = band_index(glyph)
                starts_code = CODE.match(normalize(glyph.text)) is not None
                apart = bool(pieces) and glyph.x0 - pieces[-1][1][-1].x1 > glyph.y1 - glyph.y0 and any(
                    top <= (glyph.y0 + glyph.y1) / 2 <= bottom for edge in group.bands[pieces[-1][0] + 1:band + 1]
                    for top, bottom in edge.left_rules)
                apart = apart or (dropped is not None and bool(pieces) and dropped.module.apart(pieces[-1], glyph, band))
                if pieces and not (band != pieces[-1][0] and (starts_code or apart)):
                    pieces[-1][1].append(glyph)
                else:
                    pieces.append((band, [glyph]))
            for band, piece in pieces:
                if marked is not None and marked.module.stray(piece):
                    continue
                if open_cells is not None:
                    if open_cells.module.heading(piece):
                        continue
                    if open_cells.module.total(piece):
                        totals.append(piece)
                        continue
                    if open_cells.module.wraps(piece, opener):
                        names.append(piece)
                        continue
                    opener = piece
                if (CODE.match(normalize(text(piece))) or (marked is not None and marked.module.marked(piece))
                        or (dropped is not None and dropped.module.codeless(band, piece, pieces))):
                    tokens.append((band, piece))
                else:
                    names.append(piece)
        parsed[cell] = (tokens, names)
        cell_totals[cell] = totals
    extra: dict[tuple, list[list[Glyph]]] = defaultdict(list)
    if marked is not None:
        heads = [(cell, i, piece) for cell, (tokens, _) in parsed.items()
                 for i, (_, piece) in enumerate(tokens) if marked.module.marked(piece)]
        for cell, (_, names) in parsed.items():
            kept = []
            for piece in names:
                head = next(((c, i) for c, i, token in heads if marked.module.continues(token, piece)), None)
                (extra[head] if head is not None else kept).append(piece)
            names[:] = kept
    in_column: dict[int, list[tuple[tuple, int]]] = defaultdict(list)
    for cell, (tokens, _) in parsed.items():
        for index, (band, piece) in enumerate(tokens):
            in_column[band].append((cell, index))
    claimed: dict[tuple, tuple[tuple, int]] = {}
    nearest = document_quirk('nearest_subject_code')
    for cell, (tokens, names) in parsed.items():
        for position, piece in enumerate(names):
            column = band_index(piece[0])
            span = _cell(group.bands[column], centre(piece))
            found = [(c, i) for c, i in in_column[column]
                     if _cell(group.bands[column], centre(parsed[c][0][i][1])) == span]
            if (len(found) == 1 and (TOTAL.search(normalize(text(piece))) is None or normalize(text(piece)) == '計' and any(
                    abs(piece[0].x0 - g.x0) <= 1.5 for g in parsed[found[0][0]][0][found[0][1]][1]))
                    and (found[0][0] == cell or centre(parsed[found[0][0]][0][found[0][1]][1]) <= centre(piece) + .75 * (piece[0].y1 - piece[0].y0))
                    and not (nearest is not None and nearest.module.owner(tokens, piece, centre) is not None)):
                claimed[cell, position] = found[0]
    for (cell, position), owner_token in claimed.items():
        extra[owner_token].append(parsed[cell][1][position])
    result: list[Item] = []

    def add_totals(cell: tuple) -> None:
        for piece in cell_totals.get(cell, []):
            item = Item(group, piece[0].page, [piece], None, normalize(text(piece)), 0)
            _measure(item, piece, None)
            result.append(item)

    for at, cell in enumerate(order):
        if at:
            add_totals(order[at - 1])
        tokens, names = parsed[cell]
        free = [piece for position, piece in enumerate(names) if (cell, position) not in claimed]
        if not tokens:
            if result and free and result[-1].role == 'node' and _cell(deepest, result[-1].anchor) == cell:
                for piece in free:
                    result[-1].lines.append(piece)
                    result[-1].name += normalize(text(piece))
                continue
            abolished = document_quirk('abolished_marks')
            for own in [sorted(free, key=centre)] if free and document_quirk('codeless_subject_wraps') is not None else [[piece] for piece in free]:
                name = ''.join(normalize(text(piece)) for piece in own)
                if abolished is not None:
                    name = abolished.module.strip(name)
                item = Item(group, own[0][0].page, own, None, name, 0)
                _measure(item, own[0], None)
                result.append(item)
            continue
        deepest_token = max(range(len(tokens)), key=lambda i: tokens[i][0])
        owner_of: dict[int, int] = {}
        for position, piece in enumerate(names):
            if (cell, position) in claimed:
                continue
            same = [i for i, (band, _) in enumerate(tokens) if band == band_index(piece[0])]
            owner_of[position] = same[0] if len(same) == 1 else deepest_token
            if nearest is not None and (found := nearest.module.owner(tokens, piece, centre)) is not None:
                owner_of[position] = found
        for index, (band, piece) in enumerate(tokens):
            code, name = _split_code(normalize(text(piece)), piece, dai=group.subject)
            own = [piece]
            mine = [names[p] for p, i in owner_of.items() if i == index] + extra.get((cell, index), [])
            if mine:
                y = centre(piece)
                parts = sorted([(y, name, piece)] + [(centre(n), normalize(text(n)), n) for n in mine],
                               key=lambda p: p[0])
                name = ''.join(part[1] for part in parts)
                own = [part[2] for part in parts]
            item = Item(group, piece[0].page, own, code, name, 0, level=band, fixed_anchor=centre(piece))
            item.indent = piece[0].x0
            result.append(item)
    if order:
        add_totals(order[-1])
    return result


TITLE_AMOUNT = re.compile(r'[(（]([^0-9△▲\-()（）]+?)([△▲\-]?[0-9][^()（）]*?)(?:百万円|千円|円)?(?:[)）]|$)')


def title_amount(line: list[Glyph]) -> tuple[str | None, list[Glyph]]:
    found = TITLE_AMOUNT.search(normalize(text(line)))
    if not found:
        return None, []
    kind, amount = found.group(1).strip(), found.group(2)
    if not is_amount(amount):
        return kind, []
    texts = [unicodedata.normalize('NFKC', g.text) for g in line]
    joined = ''.join(t.replace(' ', '').replace('\u3000', '') for t in texts)
    start = joined.find(amount, joined.find(kind) + len(kind))
    if start < 0:
        return kind, []
    run, position = [], 0
    for glyph, raw in zip(line, texts):
        compact = raw.replace(' ', '').replace('\u3000', '')
        lo, hi = max(start, position), min(start + len(amount), position + len(compact))
        if lo < hi:
            width = (glyph.x1 - glyph.x0) / max(len(compact), 1)
            a, b = lo - position, hi - position
            run.append(Glyph(compact[a:b], glyph.x0 + a * width, glyph.y0, glyph.x0 + b * width, glyph.y1, glyph.page, glyph.offset))
        position += len(compact)
    return kind, run


def one_heading(group: Group) -> bool:
    if len(group.bands) == 1:
        return True
    merged = document_quirk('merged_subject_heading')
    return merged is not None and merged.module.one_heading(group.bands)


def untitled(group: Group) -> bool:
    if not group.bands or not group.bands[0].header:
        return False
    first = group.bands[0]
    if group.mode in ('bands', 'names') and first.header[-1] in SUBJECT_LEVELS[1:]:
        return True
    if group.mode == 'indent' and one_heading(group) and first.header[-1] in SUBJECT_LEVELS[1:] \
            and SUBJECT_LEVELS[0] not in first.header:
        return True
    return first.header[-1] == '款項目' and not first.words and not first.stripped_codes


def title_shift(group: Group) -> bool:
    if group.mode == 'indent':
        return (one_heading(group) and bool(group.bands[0].header) and group.bands[0].header[-1] in SUBJECT_LEVELS[1:]
                and SUBJECT_LEVELS[0] not in group.bands[0].header)
    return untitled(group)


def heading_names(logical: Logical) -> dict[tuple[str, str], str]:
    found = {}
    for line in lines(logical.outside):
        value = normalize(text(line))
        match = re.match(r'^[(（]?(款|項|目)[)）]?[(（]?([0-9]+)[)）]?(.+)$', value)
        if match:
            found[match.group(1), match.group(2)] = match.group(3)
    return found


def join_last_lines(items_: list[Item], depth_of, amount_depth) -> list[Item]:
    kept: list[Item] = []
    for index, item in enumerate(items_):
        previous = kept[-1] if kept else None
        if (previous is not None and previous.role in ('node', 'note') and not previous.amounts
                and not previous.heading
                and item.role == 'node' and item.code is None and item.amounts and not item.decided
                and amount_depth(item) == depth_of(previous) and depth_of(item) > depth_of(previous)
                and not (names_another(previous.name, item.name)
                         and _priced_sibling_follows(items_, index, depth_of, depth_of(previous)))):
            previous.role = 'node'
            previous.amounts += item.amounts
            if item.lines and all(HEAD_COUNT_END.search(normalize(text(line))) for line in item.lines):
                item.amounts = []
                item.role = 'note'
                kept.append(item)
                continue
            previous.lines += item.lines
            previous.name += item.name
            continue
        kept.append(item)
    return kept


def _priced_sibling_follows(items_: list[Item], index: int, depth_of, floor: int) -> bool:
    depth = depth_of(items_[index])
    for following in items_[index + 1:]:
        if depth_of(following) <= floor:
            return False
        if following.role == 'node' and following.amounts and depth_of(following) == depth:
            return True
    return False


def owner(amount: list[Glyph], band: Band, ordered: list[Group], found: dict[int, list[Item]],
          roles: tuple[str, ...] = ('node', 'repeat', 'total'), *, ocr: bool = False, next_row: bool = False,
          name_line: dict | None = None, middles: dict[int, float] | None = None) -> Item | None:
    if band.lift:
        amount = [replace(g, y0=g.y0 + band.lift, y1=g.y1 + band.lift) for g in amount]
        band = replace(band, rows=[r + band.lift for r in band.rows], body_top=band.body_top + band.lift,
                       body_bottom=band.body_bottom + band.lift, lift=0.0)
    item = _owner(amount, band, ordered, found, roles, ocr=ocr, next_row=next_row, name_line=name_line,
                  middles={} if middles is None else middles)
    if item is None or item.role != 'repeat' or not band.rows:
        return item
    digits = [g for g in amount if g.text not in ('△', '▲')] or amount
    top, bottom = _cell(band, sum((g.y0 + g.y1) / 2 for g in digits) / len(digits))
    for group in ordered:
        if item in found[id(group)]:
            following = [i for i in found[id(group)] if i.role == 'node' and i.anchor > item.anchor and top - .5 <= i.anchor <= bottom + .5]
            return min(following, key=lambda i: i.anchor) if following else item
    return item


def _owner(amount: list[Glyph], band: Band, ordered: list[Group], found: dict[int, list[Item]],
           roles: tuple[str, ...] = ('node', 'repeat', 'total'), *, ocr: bool = False, next_row: bool = False,
           name_line: dict | None = None, middles: dict[int, float]) -> Item | None:
    def centre(line: list[Glyph]) -> float:
        if (middle := middles.get(id(line))) is None:
            middle = middles[id(line)] = sum((g.y0 + g.y1) / 2 for g in line) / len(line)
        return middle

    def anchor(item: Item) -> float:
        if (middle := middles.get(id(item))) is None:
            middle = middles[id(item)] = item.anchor
        return middle

    digits = [g for g in amount if g.text not in ('△', '▲')] or amount
    y = sum((g.y0 + g.y1) / 2 for g in digits) / len(digits)
    reach = .6 * max(g.y1 - g.y0 for g in digits)
    if ocr:
        from ingestion.generic.scan import line_reach
    line_limit = lambda line: line_reach(digits, line) if ocr else reach
    left = sorted((g for g in ordered if g.x1 <= band.x0 + 1), key=lambda g: -g.x0)
    if left and (printed_on := (name_line or {}).get(left[0].axis)) is not None \
            and (item := printed_on.module.owner(found[id(left[0])], y, line_limit, roles)) is not None:
        return item
    for group in left:
        same_line = [i for i in found[id(group)] if i.role in roles
                     and abs(anchor(i) - y) <= line_limit(i.lines[0])]
        if same_line:
            return max(same_line, key=lambda i: (i.level or 0, -abs(anchor(i) - y)))
    for group in left:
        same_line = [i for i in found[id(group)] if i.role in roles
                     and any(line and abs(centre(line) - y) <= line_limit(line) for line in i.lines)]
        if same_line:
            return max(same_line, key=lambda i: (i.level or 0, -abs(anchor(i) - y)))
    top, bottom = _cell(band, y)
    if bottom - top > 80:
        top, bottom = y - 4, y + 4
    for group in left:
        candidates = [i for i in found[id(group)] if top - .5 <= anchor(i) <= bottom + .5 and i.role in roles]
        candidates = [i for i in candidates if i.role != 'repeat'] or candidates
        if candidates:
            return max(candidates, key=lambda i: (i.level or 0, -abs(anchor(i) - y)))
    span = lambda i: (min(g.y0 for g in i.lines[0]), max(g.y1 for g in i.lines[-1]))
    for group in left:
        spanning = [i for i in found[id(group)] if i.role in roles and len(i.lines) > 1 and i.lines[0] and i.lines[-1]
                    and span(i)[0] <= y <= span(i)[1]
                    and not any(span(i)[0] < rule < span(i)[1] for rule in band.rows)]
        if spanning:
            return max(spanning, key=lambda i: (i.level or 0, -abs(anchor(i) - y)))
    height = max(g.y1 - g.y0 for g in digits)
    for group in left:
        above = [i for i in found[id(group)] if i.role in roles and i.lines and i.lines[-1]
                 and 0 < y - centre(i.lines[-1]) <= 1.8 * height
                 and not any(centre(i.lines[-1]) < rule < y for rule in band.rows)]
        if above:
            return min(above, key=lambda i: y - centre(i.lines[-1]))
    if next_row and band.rows:
        top = _cell(band, y)[0]
        for group in left:
            if not group.subject:
                continue
            above = [i for i in found[id(group)] if i.role == 'node' and i.lines and i.lines[-1]
                     and _cell(band, centre(i.lines[-1]))[1] == top]
            if above:
                return max(above, key=lambda i: centre(i.lines[-1]))
    if band.inline:
        reach_in_heights = 8 if document_quirk('tall_kind_stacks') is not None else 6
        for group in left:
            stacked = [i for i in found[id(group)] if i.role in roles and 0 <= y - i.anchor <= reach_in_heights * height]
            if stacked:
                return max(stacked, key=lambda i: i.anchor)
    return None


@dataclass
class Built:
    nodes: list[dict]
    amounts: list[dict]
    unowned: list[dict]
    notes: list[dict]
    annotations: list[dict] = field(default_factory=list)
    skipped: list = field(default_factory=list)
    repeated_codes: list = field(default_factory=list)
    repeated_amounts: list = field(default_factory=list)
    unpaid_rounds: list = field(default_factory=list)
    head_counts: list = field(default_factory=list)


def node_key(item: Item) -> str:
    x0, y0, _, _ = item.glyphs[0].original
    return 'n-' + hashlib.sha256(f'{item.page}:{x0:.2f}:{y0:.2f}:{item.group.axis}'.encode()).hexdigest()[:24]


DETAIL_PATTERNS = ('indent', 'shape', 'position')
SHAPES = (('bullet', re.compile(r'^[○〇●◎□■◇◆]')), ('paren', re.compile(r'^[(（][0-9]+[)）]')),
          ('circled', re.compile(r'^[⓪①-⑳㉑-㉟㊱-㊿❶-❿⓫-⓴]')), ('kana-paren', re.compile(r'^[(（][ア-ン][)）]')),
          ('kana', re.compile(r'^[ア-ン](?=[\s　]|[^ぁ-ゟァ-ヶー])')), ('number', re.compile(r'^[0-9]+')))


def shape_of(item: Item) -> str | None:
    raw = unicodedata.normalize('NFKC', text(item.lines[0])) if item.lines else ''
    raw = raw.strip()
    if item.group.kana is not None and item.lines and item.group.kana.module.apart(item.lines[0]):
        return 'kana'
    for name, pattern in SHAPES:
        if pattern.match(raw if name not in ('circled',) else text(item.lines[0]).strip()):
            if name == 'number' and item.code is None:
                return None
            if name == 'number' and len(item.code) > 4:
                return f'number{len(item.code)}'
            return name
    return 'number' if item.code is not None and item.code.isdigit() else None


INDENT_SPAN = 6.0


def split_wide(cluster: list[float]) -> list[list[float]]:
    if cluster[-1] - cluster[0] <= INDENT_SPAN:
        return [cluster]
    counts = Counter(round(v) for v in cluster)
    peak = max(counts, key=lambda b: (counts[b], -b))
    far = [b for b in counts if abs(b - peak) >= INDENT_SPAN]
    if not far:
        return [cluster]
    other = max(far, key=lambda b: (counts[b], -abs(b - peak)))
    low, high = sorted((peak, other))
    middle = (low + high) / 2
    valley = min(range(low + 1, high), key=lambda b: (counts.get(b, 0), abs(b - middle)))
    left = [v for v in cluster if v < valley + .5]
    right = [v for v in cluster if v >= valley + .5]
    if not left or not right:
        return [cluster]
    return split_wide(left) + split_wide(right)


def same_heading(first: str, second: str) -> bool:
    a, b = (normalize(name or '') for name in (first, second))
    a, b = (re.sub(r'^[(（]|[)）]$', '', name) for name in (a, b))
    if a == b:
        return True
    if min(len(a), len(b)) < 3 or abs(len(a) - len(b)) > 1:
        return False
    previous = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        row = [i]
        for j, cb in enumerate(b, 1):
            row.append(min(row[-1] + 1, previous[j] + 1, previous[j - 1] + (ca != cb)))
        previous = row
    return previous[-1] <= 1


def repeats(previous: Item, item: Item, ocr: bool = False) -> bool:
    if item.code is None and ABOLISHED.fullmatch(normalize(item.name or '')):
        return False
    if previous.code is None and item.code is None:
        return not item.name or normalize(previous.name or '') == normalize(item.name)
    if previous.code == item.code and (not item.name or same_heading(previous.name, item.name)):
        return True
    if not ocr:
        return False
    from ingestion.generic.scan import misread_repeat
    return misread_repeat(previous.code, previous.name, item.code, item.name)


def stacked_columns(logicals: list[Logical]) -> set[str]:
    found: set[str] = set()
    for logical in logicals:
        for band in logical.bands:
            if band.kind != 'amount':
                continue
            counts = Counter(_cell(band, sum((g.y0 + g.y1) / 2 for g in line) / len(line))
                             for line in lines(band.words)
                             if line and any(is_amount(_leading_amount(g).text) for g in line))
            if any(count >= 2 for count in counts.values()):
                found.add('／'.join(band.header))
    return found


def department_heading(item: Item, layout: dict | None = None) -> bool:
    if item.code is not None or not item.amounts:
        return False
    name = normalize(item.name)
    if re.fullmatch(r'[（(][^()（）]+[)）]', name):
        return True
    offices = quirk((layout or {}).get(item.group.axis), 'office_departments')
    shares = quirk((layout or {}).get(item.group.axis), 'department_amounts')
    return (offices is not None and offices.module.heading(name)) or (shares is not None and shares.module.heading(name))


def closing_department_headings(ordered: list[Item], layout: dict | None = None) -> set[int]:
    closing: set[int] = set()
    for index, item in enumerate(ordered):
        if item.group.subject or not department_heading(item, layout):
            continue
        shares = quirk((layout or {}).get(item.group.axis), 'department_amounts')
        parts = []
        for position in range(index + 1, len(ordered)):
            other = ordered[position]
            if other.group.subject and not other.amounts and other.page != item.page:
                depths = document_quirk('title_depths')
                open_one = next((s for s in reversed(ordered[:position]) if s.group.subject and s.level == other.level
                                 and (depths is None or s.title_depth == other.title_depth)), None)
                if open_one is not None and repeats(open_one, other, ocr=True):
                    continue
                if shares is not None:
                    continue
                break
            if other.group.subject:
                break
            if other.group.axis != item.group.axis:
                if document_quirk('spread_columns') is not None:
                    continue
                break
            start = lambda it: it.lines[0][0].x0
            slack = heading_slack(item.lines[0][0])
            if start(other) < start(item) - slack:
                break
            if department_heading(other, layout) or (shares is not None and other.code is not None):
                break
            if abs(start(other) - start(item)) <= slack and other.role in ('node', 'note') and other.amounts:
                parts.append(other)
        first = lambda it: number(normalize(text(it.amounts[0][1]))) or 0
        if parts and sum(first(p) for p in parts) == first(item):
            closing.add(id(item))
    return closing


def prints_phase(logical: Logical) -> bool:
    known = {label for _, label in phase_dictionary()}
    return any(band.kind == 'amount' and (('／'.join(band.header) in known) or (band.header and band.header[-1] in known)
                                           or any(part in known for part in band.header))
               for band in logical.bands)


def heading_slack(first: Glyph) -> float:
    slack = document_quirk('department_heading_slack')
    return slack.module.slack(first) if slack is not None else 3


def layout_name_start(item: Item, hang_chars: int | None = None) -> float:
    if item.code is None:
        return _name_start(item)
    if hang_chars:
        first = item.lines[0][0]
        return first.x0 + (first.y1 - first.y0) * hang_chars
    found = CODE.match(normalize(text(item.lines[0])))
    if found is None:
        return _name_start(item)
    remaining = code_length(item.lines[0], len(found.group()))
    for glyph in item.lines[0]:
        if remaining < len(glyph.text):
            prefix = glyph.text[:remaining]
            return glyph.x0 + (glyph.y1 - glyph.y0) * sum(.5 if c.isascii() else 1 for c in prefix)
        remaining -= len(glyph.text)
    return item.indent


def _value(item: Item) -> int | None:
    return number(normalize(text(item.amounts[0][1])).strip('()（）')) if item.amounts else None


def apply_layout(items: list[Item], settings: dict, column_amount_items: set[int],
                 subject_starts: tuple[float, ...] = (), run_state: dict | None = None,
                 edge: float | None = None) -> list[Item]:
    result = []
    marks = settings.get('marks', {})
    ordered_marks = sorted(marks, key=lambda mark: (-len(normalize(mark)), mark))
    shapes = {'1': 'number', '(1)': 'paren', 'ア': 'kana', '①': 'circled'}
    note_kinds = {normalize(prefix): kind for prefix, kind in settings.get('note_kinds', {}).items()}
    note_runs = {normalize(prefix): kind for prefix, kind in settings.get('note_runs', {}).items()}
    prefixes = note_prefixes(settings)
    rows = quirk(settings, 'rows')
    spaced = document_quirk('letter_spaced_lines')
    overlap = quirk(settings, 'wrapped_line_overlap')
    edge_quirk = quirk(settings, 'wrap_reaches_edge')
    unnumbered = quirk(settings, 'unnumbered_shift')
    highlights = quirk(settings, 'listed_highlights')
    whole = quirk(settings, 'whole_name_notes')
    dots = quirk(settings, 'dot_bullets')
    whole_names = {normalize(name): kind for name, kind in whole.value.items()} if whole is not None else {}
    tables, tabled = quirk(settings, 'rate_tables'), False
    numbered_heads: set[int] = set()
    indented, numbered_x = quirk(settings, 'indented_counts'), None
    for item in items:
        if rows is not None:
            rows.module.unnumber(item)
        if settings.get('wrap'):
            item.indent = layout_name_start(item, settings.get('hang_chars'))
        if dots is not None:
            dots.module.shift(item)
        raw = normalize(text(item.lines[0]))
        note = (raw.startswith(prefixes) and not raw.startswith('(仮称)')) or raw in whole_names
        if note and (paren := quirk(settings, 'numbered_paren_items')) is not None and paren.module.numbered(raw):
            note = False
            paren.module.tighten(item)
            numbered_heads.add(id(item))
        if tables is not None and (tabled := tables.module.within(raw, item, tabled, tables.value)) and not note:
            note, item.hint = True, tables.module.KIND
        if not note and highlights is not None and highlights.module.listed(item) and id(item) not in column_amount_items:
            note, item.hint = True, highlights.module.KIND
        waiting = result[-1] if result else None
        if (note and raw.startswith(('(', '（')) and settings.get('wrap') == 'amount_on_last_line' and waiting is not None and waiting.role in ('node', 'note')
                and not waiting.amounts and id(waiting) not in column_amount_items
                and waiting.page == item.page
                and -max(g.y1 - g.y0 for g in item.glyphs) <= waiting.indent - item.lines[0][0].x0
                <= max(g.y1 - g.y0 for g in item.glyphs) + .5
                and 0 <= item.y0 - waiting.y1 <= max(g.y1 - g.y0 for g in item.glyphs)):
            note = False
            item.code, item.name, item.indent = None, raw, waiting.indent
        if ((counts := quirk(settings, 'head_counts')) is not None and item.code is not None and not item.amounts
                and id(item) not in column_amount_items and counts.module.matches(raw)):
            note, item.hint, item.role = False, counts.module.HINT, 'annotation'
        mark = next((m for m in ordered_marks
                     if (shape_of(item) == shapes[m] if m in shapes else raw.startswith(normalize(m)))), None)
        if (not note and mark is not None and marks[mark] == 1 and indented is not None and item.role in ('node', 'note')
                and indented.module.note(item, numbered_x, id(item) in column_amount_items, float(indented.value))):
            note, item.hint = True, indented.module.KIND
        elif not note and mark is not None and marks[mark] in (1, 2):
            numbered_x = item.lines[0][0].x0
        if (not note and (bare := quirk(settings, 'unnumbered_notes')) is not None and item.role in ('node', 'note')
                and id(item) not in column_amount_items and bare.module.note(item, mark, result[-1] if result else None)):
            note, item.hint = True, bare.module.KIND
        run_head = next((kind for prefix, kind in note_runs.items() if raw.startswith(prefix)), None)
        if run_state is not None:
            if run_head is not None:
                note = True
                run_state['kind'] = run_head
                run_state['subject'] = bisect_right(subject_starts, item.anchor)
            elif note:
                run_state['kind'] = None
            elif run_state.get('kind') is not None:
                if run_state.get('subject') is None:
                    if bisect_right(subject_starts, item.anchor) == 0:
                        note, item.hint = True, run_state['kind']
                        run_state['subject'] = 0
                    else:
                        run_state['kind'] = None
                elif bisect_right(subject_starts, item.anchor) == run_state.get('subject'):
                    note, item.hint = True, run_state['kind']
                else:
                    run_state['kind'] = None
        if note:
            item.hint = whole_names.get(raw) or next((kind for prefix, kind in note_kinds.items() if raw.startswith(prefix)), item.hint)
            if run_head is not None:
                item.hint = run_head
            if id(item) in column_amount_items:
                raise ValueError(f'Configured note carries separate-column money: p{item.page} {item.name!r}')
            item.role = 'annotation'
        elif mark is not None and item.role in ('node', 'note'):
            if marks[mark] == '説明':
                if item.amounts or id(item) in column_amount_items:
                    raise ValueError(f'Configured explanation carries money: p{item.page} {item.name!r}')
                item.role = 'note'
            else:
                item.level = marks[mark] - 1
        elif unnumbered is not None and unnumbered.module.shift(item, note, unnumbered.value, id(item) in column_amount_items):
            item.unnumbered_shift = unnumbered.value
        if (aligned := quirk(settings, 'codeless_at_names')) is not None:
            item.name_aligned = float(aligned.value)
        previous = result[-1] if result else None
        if previous and (over := quirk(settings, 'name_over_code_line')) is not None and over.module.heads(previous, item, column_amount_items):
            item.name = previous.name + item.name
            item.lines = item.lines + previous.lines
            item.indent = previous.indent
            result[-1] = item
            continue
        if (previous and (previous.role == 'annotation' or id(previous) in numbered_heads)
                and not previous.amounts and item.page == previous.page
                and (opened := ''.join(normalize(text(line)) for line in previous.lines)).startswith(('(', '（'))
                and len(re.findall(r'[(（]', opened)) > len(re.findall(r'[)）]', opened))
                and (item.amounts or re.search(r'[)）]$', normalize(text(item.lines[-1]))))
                and 0 <= item.y0 - previous.y1 <= max(g.y1 - g.y0 for g in item.glyphs)):
            if id(item) in column_amount_items:
                raise ValueError(f'Configured note carries separate-column money: p{item.page} {item.name!r}')
            previous.name += ''.join(normalize(text(line)) for line in item.lines)
            previous.lines += item.lines
            previous.amounts += item.amounts
            continue
        if (rows is not None and previous and item.code is None and mark is None and not note
                and rows.module.same_row(previous, item)):
            previous.name += item.name
            previous.lines += item.lines
            continue
        if (previous and spaced is not None and item.code is None and previous.code is None and mark is None and not note
                and item.role == 'note' and not item.amounts and previous.role == 'node' and item.page == previous.page
                and spaced.module.same_line_after(item, previous)):
            previous.lines[0] = item.lines[0] + previous.lines[0]
            previous.name = item.name + previous.name
            previous.indent = item.indent
            continue
        if (previous and not previous.amounts and id(previous) not in column_amount_items and item.code is None and item.project is None
                and mark is None and not note
                and item.role in ('node', 'note') and previous.role in ('node', 'note', 'annotation')
                and (settings.get('wrap') == 'amount_on_last_line' or normalize(text(previous.lines[0])).startswith(prefixes))
                and not (previous.lines and all(HEAD_COUNT_END.search(normalize(text(line))) for line in previous.lines))
                and item.page == previous.page
                and bisect_right(subject_starts, previous.anchor) == bisect_right(subject_starts, item.anchor)
                and (edge_quirk is None or (edge_quirk.module.reaches(previous.lines[-1], edge)
                                           and (item.amounts or edge_quirk.module.falls_short(item.lines[-1], edge))))
                and (((abs(item.indent - previous.indent) <= 3 + float(settings.get('name_start_slack', 0))
                       or (edge_quirk is not None and edge_quirk.module.reaches(previous.lines[-1], edge)
                           and abs(item.indent - previous.indent) <= max(g.y1 - g.y0 for g in item.glyphs)))
                      and -max(spaced.module.overlap(max(g.y1 - g.y0 for g in item.glyphs)) if spaced is not None else 0,
                               float(overlap.value) * max(g.y1 - g.y0 for g in item.glyphs) if overlap is not None else 0)
                      <= item.y0 - previous.y1 <= max(g.y1 - g.y0 for g in item.glyphs))
                     or (spaced is not None and spaced.module.same_line_after(previous, item)))):
            if previous.role == 'annotation' and id(item) in column_amount_items:
                raise ValueError(f'Configured note carries separate-column money: p{item.page} {item.name!r}')
            if item.role == 'node' and previous.role == 'note':
                previous.role = 'node'
            previous.name += item.name
            previous.lines += item.lines
            previous.amounts += item.amounts
            previous.kinds += item.kinds
            continue
        result.append(item)
    if rows is not None:
        rows.module.flatten(result)
    if (funding := quirk(settings, 'amount_on_funding_line')) is not None:
        funding.module.move(result)
    columns = quirk(settings, 'name_columns')
    columned = columns.module.columned(result) if columns is not None else []
    if (fitted := quirk(settings, 'fitted_names')) is not None:
        fitted.module.shift(result, fitted.value)
    for item, base in columned:
        item.indent = base.indent
    return result


def mixed_document(logicals: list[Logical]) -> bool:
    return any(l.ocr for l in logicals) and any(not l.ocr for l in logicals)


def snap_ocr_levels(own: list[Item], centres: list[float]) -> None:
    if len(centres) < 2 or len(own) < 3 * len(centres):
        return
    shift = sorted(i.indent - min(centres, key=lambda c: abs(c - i.indent)) for i in own)[len(own) // 2]
    middles = [c + shift for c in centres]
    for _ in range(20):
        groups_: list[list[float]] = [[] for _ in middles]
        for item in own:
            groups_[min(range(len(middles)), key=lambda k: abs(middles[k] - item.indent))].append(item.indent)
        middles = [sum(g) / len(g) if g else m for g, m in zip(groups_, middles)]
    if all(b - a >= 2 * INDENT_SPAN / 3 for a, b in zip(middles, middles[1:])):
        for item in own:
            item.indent = centres[min(range(len(middles)), key=lambda k: abs(middles[k] - item.indent))]


def level_indents(all_items: list, mixed: bool) -> tuple[dict[str, list[float]], set[str]]:
    nodes = lambda group, found: [i.indent for i in found[id(group)] if i.role == 'node']
    printed = {g.axis for l, ordered, found in all_items if not l.ocr for g in ordered
               if not g.subject and nodes(g, found)} if mixed else set()
    indents: dict[str, list[float]] = defaultdict(list)
    for logical, ordered, found in all_items:
        for group in ordered:
            if not group.subject and not (logical.ocr and group.axis in printed):
                indents[group.axis] += nodes(group, found)
    return indents, printed


def build(logicals: list[Logical], judge=None, pattern: str = 'bands', detail: str | dict = 'indent',
          layout: dict | None = None, codes_right: bool = False, *, strict: bool = False,
          amounts_next_row: bool = False, document: dict | None = None) -> Built:
    name_lines = {axis: quirk(settings, 'name_line') for axis, settings in (layout or {}).items()
                  if isinstance(settings, dict) and quirk(settings, 'name_line') is not None}
    shapes: dict[str, list[str]] = {}
    anchors: dict[str, dict[str, tuple[float, float, int]]] = {}
    stack: list[Item] = []
    branch: dict[str, list[Item]] = {}
    levels: dict[str, list[float]] = {}
    nodes, amounts, unowned, notes = [], [], [], []
    placed: list[Item] = []
    departments: dict[tuple, str | None] = {}
    opened_departments: dict[str, tuple[str | None]] = {}
    opened_projects: dict[str, tuple[str, str, list[Glyph]]] = {}
    closed_groups: set[int] = set()
    head_counts: list[Glyph] = []
    detail_groups: dict[str, Group] = {}
    repeated_codes: list = []
    bracketed = quirk(document, 'bracketed_subjects')
    marked_subjects = quirk(document, 'marked_subjects')
    between_lines = quirk(document, 'amounts_between_name_lines')
    owners = ('node', 'total') if quirk(document, 'repeated_heading_owns_nothing') is not None else ('node', 'repeat', 'total')
    for logical in logicals:
        for group in groups(logical, pattern):
            if (group.subject and group.mode == 'indent') or (not group.subject and group.axis == '款項目'):
                repeated_codes.extend(strip_ancestor_codes(group))
    unowned_runs: list[tuple[dict, list[Glyph]]] = []
    annotations: list[tuple[Item, str, list[Glyph], str | None]] = []
    remarks: list[dict] = []
    unpaid_rounds: list[Glyph] = []
    all_items: list[tuple[Logical, list[Group], dict[int, list[Item]]]] = []
    column_amount_items: set[int] = set()
    taught = [logical for logical in logicals if not logical.ocr] or logicals
    margins = code_margins(taught)
    edges = number_edges(taught, pattern)
    limits, priced = line_limits(taught), priced_rows(taught, layout)
    text_name_edges = text_edges(taught)
    name_edges = text_name_edges
    stacking = stacked_columns(taught)
    scanned = [logical for logical in logicals if logical.ocr] if taught is not logicals else []
    if scanned:
        scan_margins, scan_edges, scan_limits = code_margins(scanned), number_edges(scanned, pattern), line_limits(scanned)
        scan_priced = priced_rows(scanned, layout)
        scan_name_edges = text_edges(scanned)
        text_taught = (margins, edges, limits, priced, text_name_edges)
    skipped: list[Logical] = []
    gaps = document_quirk('code_gap_wraps')
    labelled = document_quirk('labelled_amount_cells')
    uncounted = document_quirk('uncounted_subject_lines')
    open_headings: dict[str, tuple[int, float]] = {}
    summing: dict[str, list] = {}
    flushing: dict[str, tuple] = {}
    flush_heads: dict[int, bool] = {}
    funding_blocks: dict[str, bool] = {}
    for logical in logicals:
        if scanned:
            margins, edges, limits, priced, name_edges = \
                (scan_margins, scan_edges, scan_limits, scan_priced, scan_name_edges) if logical.ocr else text_taught
        ordered = groups(logical, pattern)
        if not any(g.subject for g in ordered) and not prints_phase(logical):
            skipped.append(logical)
            continue
        found = {}
        for group in ordered:
            header = '／'.join(group.bands[0].header) if not group.subject else group.axis
            if not group.subject:
                header = group.axis if group.axis in group.bands[0].header else header
                header = '／'.join(group.bands[0].header[:group.bands[0].header.index(group.axis) + 1]) \
                    if group.axis in group.bands[0].header else header
            roles = None
            if judge is not None and not group.subject:
                roles = judged_roles(judge, group, margins.get(group.axis))
            if not group.subject:
                column = [w for band in logical.bands if band.kind == 'amount' and band.header[:1] == (group.axis,)
                          and group.x1 - 1 <= band.x0 for w in band.words if is_amount(w.text)]
                if not column and group.axis in group.bands[0].header[1:]:
                    prefix = group.bands[0].header[:group.bands[0].header.index(group.axis) + 1]
                    column = [w for band in logical.bands if band.kind == 'amount' and band.header[:len(prefix)] == prefix
                              and group.x1 - 1 <= band.x0 for w in band.words if is_amount(w.text)]
                group_items = items(group, header, margins.get(group.axis), roles, limits.get(group.axis), logical.ocr,
                                    bool(layout and layout.get(group.axis, {}).get('amount_brackets')),
                                    (layout or {}).get(group.axis), column_amounts=column,
                                    priced=priced.get(group.axis), edge=name_edges.get(group.axis))
            elif group.mode == 'indent':
                group_items = items(group, group.axis, joined_codes=not logical.ocr,
                                    settings={'quirks': {'repeated_subject_headings': True}}
                                    if quirk(document, 'repeated_subject_headings') is not None else None)
                if group.subject and (between := quirk(document, 'code_between_name_lines')) is not None:
                    group_items = between.module.join(group_items)
            else:
                for band in group.bands:
                    band.words = split_glued_numbers(band.words, edges)
                group_items = subject_items(group, quirk(document, 'marked_subjects') or quirk(document, 'bracketed_subjects'),
                                            quirk(document, 'codeless_beside_repeated_code'))
            if not group.subject:
                group_items = join_transfer_tails(group_items, layout)
                if (between := quirk(document, 'code_between_name_lines')) is not None:
                    group_items = between.module.join(group_items)
                if (centered := quirk((layout or {}).get(group.axis), 'centered_codes')) is not None:
                    group_items = centered.module.regroup(group_items, centered.value)
                group_items = join_heads_above_codes(group_items)
                if (digit_set := quirk(document, 'digit_set_codes')) is not None:
                    digit_set.module.measure(group_items, digit_set.value)
            if group.subject and uncounted is not None:
                group_items = uncounted.module.split(uncounted.value, group_items)
            funding = funding_blocks.get(group.axis, False) if group.subject else False
            for position, item in enumerate(group_items):
                if group.subject and item.code is None and not item.amounts and item.name and not TOTAL.search(item.name):
                    if normalize(item.name).startswith(FUNDING_HEADING):
                        funding = True
                    elif funding and priced_row(logical, item):
                        funding = False
                    if funding:
                        item.role = 'note'
                        continue
                if item.code is not None or item.amounts or item.level == -1 or TOTAL.search(item.name or ''):
                    funding = False
                if (TRANSFER.search(PAREN_TAIL.sub('', item.name)) and not group.subject
                        and not is_plain_name(layout, item)):
                    item.role = 'annotation'
                elif item.code is None and TOTAL.search(item.name):
                    item.role = 'total'
                elif (group.subject and item.code is None and uncounted is not None
                      and uncounted.module.declared(uncounted.value, item.name) is not None):
                    item.role = 'total'
                elif item.code is None and not item.amounts and not group.subject:
                    item.heading = heads_items(layout, group_items, position)
                    if (flush := quirk((layout or {}).get(group.axis), 'flush_headings')) is not None and flush.module.declared(item, flush.value):
                        item.heading = flush_heads[id(item)] = True
                    item.role = 'node' if item.heading else 'note'
                elif (item.code is None and item.amounts and not group.subject and not item.kinds
                      and not is_plain_name(layout, item)
                      and (kind_of(PAREN_TAIL.sub('', item.name)) is not None or is_account_code(item.name))):
                    item.role = 'annotation'
            if group.subject:
                funding_blocks[group.axis] = funding
            found[id(group)] = group_items
        subject = next((g for g in ordered if g.subject), None)
        if subject is not None and (untitled(subject) or logical.opening) and logical.level_titles is not None:
            before, one_line = None, document_quirk('titles_on_one_line')
            for level_name, code, name, line, amount in logical.level_titles:
                title = Item(subject, line[0].page, [line], code, name, line[0].x0, level=-1, level_name=level_name,
                             title_depth=SUBJECT_LEVELS.index(level_name) + 1)
                if amount is not None:
                    title.amounts.extend(amount if isinstance(amount, list) else [amount])
                if one_line is not None and before is not None:
                    one_line.module.follow(before, title, line)
                before = title
                found[id(subject)].append(title)
            found[id(subject)].sort(key=lambda i: i.anchor)
        elif subject is not None and untitled(subject):
            for code, name, line in logical.titles:
                indent = subject.bands[0].x0 + (line[0].y1 - line[0].y0) if subject.mode == 'indent' else line[0].x0
                title = Item(subject, line[0].page, [line], code, name, indent, level=-1, level_name='款')
                kind, run = title_amount(line)
                if kind and run and is_amount(normalize(text(run))):
                    title.amounts.append((kind, run))
                elif kind:
                    unowned.append({'kind': 'unreadable amount', 'page': line[0].page, 'text': normalize(text(line))})
                found[id(subject)].insert(0, title)
        middles: dict[int, float] = {}
        for band in logical.bands:
            if band.kind != 'amount':
                continue
            for line in lines(band.words):
                money = [g for g in line if is_amount(g.text)]
                if not money:
                    continue
                target = owner(money, band, ordered, found, roles=(*owners, 'note'), name_line=name_lines, middles=middles)
                if target is not None:
                    column_amount_items.add(id(target))
                if target is not None and target.role == 'note':
                    target.role = 'node'
                if layout:
                    note_target = owner(money, band, ordered, found, roles=('node', 'repeat', 'total', 'note', 'annotation'),
                                        name_line=name_lines, middles=middles)
                    prefixes = note_prefixes(layout.get(note_target.group.axis, {})) if note_target is not None else ()
                    if note_target is not None and normalize(text(note_target.lines[0])).startswith(prefixes):
                        column_amount_items.add(id(note_target))
        if subject is not None:
            found[id(subject)] = join_codeless_tails(found[id(subject)], column_amount_items)
        all_items.append((logical, ordered, found))
    subject_pattern = load_pattern("subject", pattern)
    alignment = (subject_pattern.alignment(all_items, codes_right, quirk(document, 'glued_subject_codes'))
                 if pattern == "indent" else None)
    for logical, ordered, found in all_items:
        for group in ordered:
            if not group.subject:
                continue
            kept = []
            for item in found[id(group)]:
                previous = kept[-1] if kept else None
                abolished = document_quirk('unnumbered_abolished_names')
                if (previous is not None and previous.name
                        and (previous.code is not None or (id(previous) in column_amount_items and (
                            logical.level_titles is not None
                            or (abolished is not None and not TOTAL.search(previous.name))))
                             or (abolished is not None and id(previous) not in column_amount_items
                                 and id(item) in column_amount_items and not TOTAL.search(previous.name)))
                        and not (abolished is not None and id(previous) in column_amount_items
                                 and not abolished.module.same_row(logical, previous, item, _cell))
                        and previous.role == item.role == 'node' and item.code is None and item.name
                        and not item.amounts and not ABOLISHED.fullmatch(item.name)
                        and not (item.level == -1 and document_quirk('unnumbered_titles') is not None)
                        and not (item.level == -1 and previous.level == -1 and item.title_depth != previous.title_depth)
                        and not (bracketed is not None and item.lines and bracketed.module.marked(item.lines[0]))
                        and (id(item) not in column_amount_items
                             or ((id(previous) not in column_amount_items or labelled is not None)
                                 and same_amount_cell(logical, previous, item))
                             or stacked_under(logical, previous, item))
                        and not TOTAL.search(item.name) and item.page == previous.page
                        and (abs(item.indent - previous.indent) <= max(3, line_height(item) / 3)
                             or (gaps is not None and gaps.module.wraps(previous, item))
                             if group.mode == 'indent' else
                             group.bands[item.level].header[-1] == group.bands[previous.level].header[-1])
                        and (-line_height(item) / 4 <= item.y0 - previous.y1 <= line_height(item)
                             or (logical.level_titles is not None and within_row(logical, previous, item)))):
                    previous.name += item.name
                    previous.lines += item.lines
                    if id(item) in column_amount_items:
                        column_amount_items.add(id(previous))
                    continue
                kept.append(item)
            if group.subject and (dropped_moku := quirk(document, 'codeless_priced_moku')) is not None:
                dropped_moku.module.shift(kept, group, column_amount_items,
                                          lambda item: bracketed is not None and bool(item.lines) and bracketed.module.marked(item.lines[0]))
            if group.mode == "indent":
                subject_pattern.align(logical, group, kept, alignment)
                if group.subject and (digit_set := quirk(document, 'digit_set_codes')) is not None \
                        and quirk(document, 'codes_across_level_rules') is None:
                    digit_set.module.align(kept, digit_set.value)
            found[id(group)] = kept
    for position, ((_, ordered, found), (_, next_ordered, next_found)) in enumerate(zip(all_items, all_items[1:])):
        for group in ordered:
            tail = found[id(group)][-1] if group.subject and found[id(group)] else None
            if (tail is None or tail.role != 'node' or not tail.name
                    or (tail.code is None and len(re.findall(r'[(（]', tail.name)) <= len(re.findall(r'[)）]', tail.name)))):
                continue
            tail_band = group.bands[tail.level or 0]
            if abs(_cell(tail_band, tail.anchor)[1] - tail_band.body_bottom) > .5:
                continue
            opened, shallowest = [tail.name], tail.indent
            earlier = [i for _, o, f in all_items[:position + 1] for g in o if g.subject and g.axis == group.axis
                       for i in f[id(g)][:-1 if f is found else None]]
            for item in reversed(earlier):
                if item.role == 'node' and item.code is not None and item.indent < shallowest - 3:
                    opened.append(item.name)
                    shallowest = item.indent
            for other in next_ordered:
                if not other.subject or not next_found[id(other)]:
                    continue
                previous_head = None
                for head in list(next_found[id(other)]):
                    if head.level == -1 and any(i.code == head.code and same_heading(i.name, head.name) for i in earlier + [tail]):
                        continue
                    if any(same_heading(''.join(reversed(opened[:count])), head.name) for count in range(1, len(opened) + 1)):
                        break
                    if (head.code is not None or head.amounts or id(head) in column_amount_items
                            or re.match(r'[(（]\s*[)）]', head.name or '')
                            or head.role != 'node' or not head.name or TOTAL.search(head.name)
                            or not 0 < head.page - tail.page <= 2
                            or [b.header for b in other.bands] != [b.header for b in group.bands]):
                        break
                    head_band = other.bands[head.level or 0]
                    if previous_head is None and abs(_cell(head_band, head.anchor)[0] - head_band.body_top) > .5:
                        break
                    if previous_head is not None and (head.page != previous_head.page
                            or head.level != previous_head.level
                            or not 0 <= head.y0 - previous_head.y1 <= max(g.y1 - g.y0 for g in head.glyphs)):
                        break
                    tail.name += head.name
                    next_found[id(other)].remove(head)
                    previous_head = head
                break
    for (_, ordered, found), (_, next_ordered, next_found) in zip(all_items, all_items[1:] if document_quirk('account_code_transfers') else ()):
        for group in ordered:
            tail = found[id(group)][-1] if not group.subject and found[id(group)] else None
            if tail is None or tail.role != 'annotation' or tail.code is not None or tail.hint is not None \
                    or not is_account_code(tail.name):
                continue
            for other in next_ordered:
                head = next_found[id(other)][0] if not other.subject and other.axis == group.axis \
                    and next_found[id(other)] else None
                if head is not None and head.code is None and not head.amounts and 0 <= head.page - tail.page <= 2:
                    tail.hint = kind_of(head.name, words=True)
                    break
    note_run_states: dict[str, dict] = {}
    subject_starts: tuple[float, ...] = ()
    for logical, ordered, found in all_items:
        for state in note_run_states.values():
            if (state.get('subject') or 0) != len(subject_starts):
                state['kind'] = None
            state['subject'] = None
        subject_starts = tuple(sorted({subject_row(i, logical)[0] for g in ordered if g.subject
                                       for i in found[id(g)] if i.role == 'node'}))
        for group in ordered:
            if not group.subject:
                group.kana = quirk((layout or {}).get(group.axis), 'kana_set_apart')
                group.numbers_right = quirk((layout or {}).get(group.axis), 'numbers_set_right')
                if (rows_from := quirk((layout or {}).get(group.axis), 'rows_from')) is not None:
                    found[id(group)] = rows_from.module.with_empty_rows(found[id(group)], group, logical, rows_from.value)
                if layout and group.axis in layout:
                    found[id(group)] = apply_layout(found[id(group)], layout[group.axis], column_amount_items,
                                                   subject_starts,
                                                   run_state=note_run_states.setdefault(group.axis, {}),
                                                   edge=(scan_name_edges if scanned and logical.ocr else text_name_edges).get(group.axis))
                note_breakdown(found[id(group)], subject_starts,
                               1 if (layout or {}).get(group.axis, {}).get('single_part_notes') else 2)
    tails: dict[str, Item] = {}
    for _, ordered, found in all_items:
        for group in ordered:
            if group.subject:
                continue
            mine = found[id(group)]
            previous = tails.get(group.axis)
            if (((layout or {}).get(group.axis, {}).get('wrap') == 'amount_on_last_line'
                 or quirk((layout or {}).get(group.axis), 'amount_on_next_page') is not None
                 or quirk((layout or {}).get(group.axis), 'amount_over_page') is not None) and previous is not None
                    and mine and not mine[0].name and mine[0].amounts and mine[0].code is None
                    and not previous.amounts and previous.name
                    and previous.role in ('node', 'note', 'annotation')
                    and (mine[0].page - previous.page == 1
                         or (mine[0].page - previous.page == 2
                             and quirk((layout or {}).get(group.axis), 'wrapped_names_over_pages') is not None))):
                first = mine.pop(0)
                previous.lines += first.lines
                previous.amounts += first.amounts
                if previous.role == 'note' and not reads_as_note(previous.name):
                    previous.role = 'node'
            elif (previous is not None and mine
                  and (((over := quirk((layout or {}).get(group.axis), 'names_over_pages')) is not None
                        and over.module.runs_on(previous, mine[0]))
                       or ((wrapped := quirk((layout or {}).get(group.axis), 'wrapped_names_over_pages')) is not None
                           and wrapped.module.runs_on(previous, mine[0])))):
                first = mine.pop(0)
                previous.role = 'node'
                previous.name += first.name
                previous.lines += first.lines
                previous.amounts += first.amounts
            elif (previous is not None and mine
                  and (bracket := quirk((layout or {}).get(group.axis), 'bracket_tails')) is not None
                  and bracket.module.runs_on(previous, mine[0])):
                first = mine[0]
                shown = normalize(text(first.lines[0]))
                previous.name += shown
                previous.lines.append(first.lines[0])
                if len(first.lines) > 1 and first.name.startswith(shown):
                    first.lines, first.name = first.lines[1:], first.name[len(shown):]
                else:
                    mine.pop(0)
            elif (previous is not None and mine
                  and (headings := quirk((layout or {}).get(group.axis), 'headings')) is not None
                  and headings.module.heads_over_page(layout, previous, mine[0])):
                previous.role = 'node'
                previous.heading = True
            elif previous is not None and (tail := quirk((layout or {}).get(group.axis), 'name_tails_over_pages')) is not None:
                while mine and tail.module.runs_on(previous, mine[0]):
                    previous.name += mine.pop(0).name
            if (previous is not None and previous.code is not None and not previous.amounts and mine
                    and mine[0].amounts and previous.lines and mine[0].lines
                    and transfer_side(previous, 'から') and transfer_side(mine[0], 'へ')
                    and mine[0].page == previous.page + 1 and not is_plain_name(layout, previous)
                    and abs(mine[0].lines[0][0].x0 - previous.lines[0][0].x0) <= 2):
                first = mine.pop(0)
                previous.name = previous.code + previous.name + (first.code or '') + first.name
                previous.code = None
                previous.lines += first.lines
                previous.amounts += first.amounts
                previous.kinds += first.kinds
            if mine:
                tails[group.axis] = mine[-1]
    for axis, hints in (layout or {}).items():
        if not (chars := hints.get('indent_chars')):
            continue
        axis_items = [i for _, ordered, found in all_items for g in ordered if not g.subject and g.axis == axis
                      for i in found[id(g)] if i.role == 'node']
        first = lambda i: next((line[0] for line in i.lines if line and line[0].text[:1].isdigit()), i.lines[0][0])
        ink = quirk(hints, 'opening_bracket_ink') is not None
        start = lambda i: first(i).x0 - ((first(i).y1 - first(i).y0) / 2
                                         if ink and i.code is None and first(i).text[:1] in '(（「『【〔' else 0)
        origin = min((start(i) - i.group.x0 for i in axis_items), default=0)
        heights = sorted(first(i).y1 - first(i).y0 for i in axis_items)
        usual = heights[len(heights) // 2] if heights else 0
        for item in axis_items:
            if item.level is None:
                height = max(first(item).y1 - first(item).y0, usual)
                steps = (start(item) - item.group.x0 - origin) / (chars * height)
                item.level = floor(steps + .4)
    if pattern == "indent":
        subject_pattern.learn_levels(all_items, quirk(document, 'codeless_name_levels'),
                                     quirk(document, 'stray_subject_starts'))
    for axis, hints in (layout or {}).items():
        if (edge := quirk(hints, 'column_edge')) is not None:
            edge.module.shift(all_items, axis)
    indents, printed = level_indents(all_items, mixed_document(logicals))
    for axis, values in indents.items():
        clusters: list[list[float]] = []
        for value in sorted(values):
            if clusters and value - clusters[-1][-1] <= 3:
                clusters[-1].append(value)
            else:
                clusters.append([value])
        clusters = [part for cluster in clusters for part in split_wide(cluster)]
        minimum = max(2, len(values) // 200)
        kept = [c for c in clusters if len(c) >= minimum]
        centres = [sum(c) / len(c) for c in kept]
        for c in clusters:
            if len(c) < minimum and all(abs(sum(c) / len(c) - centre) >= 6 for centre in centres):
                kept.append(c)
                centres.append(sum(c) / len(c))
        levels[axis] = sorted(sum(c) / len(c) for c in kept)
    if (jitter := document_quirk('ocr_start_jitter')) is not None:
        levels = {axis: jitter.module.merge(centres) for axis, centres in levels.items()}
    if mixed_document(logicals):
        for axis, centres in ((a, c) for a, c in levels.items() if a in printed):
            snap_ocr_levels([i for l, ordered, found in all_items if l.ocr for g in ordered if not g.subject and g.axis == axis
                             for i in found[id(g)] if i.role == 'node'], centres)
    depth_of = lambda item: 1 + min(range(len(levels[item.group.axis])),
                                    key=lambda i: abs(levels[item.group.axis][i] - item.indent))
    columns: dict[str, dict[int, Counter]] = defaultdict(lambda: defaultdict(Counter))
    for _, ordered, found in all_items:
        for group in ordered:
            if group.subject or not levels.get(group.axis):
                continue
            for item in found[id(group)]:
                if item.role == 'node' and item.amounts:
                    columns[group.axis][round(item.amounts[0][1][-1].x1 - item.amounts[0][1][-1].offset)][depth_of(item)] += 1
    amount_depth = lambda item: next((c.most_common(1)[0][0] for x, c in columns[item.group.axis].items()
                                      if abs(x - round(item.amounts[0][1][-1].x1 - item.amounts[0][1][-1].offset)) <= 2), None)
    for _, ordered, found in all_items:
        for group in ordered:
            if group.subject or not levels.get(group.axis):
                continue
            found[id(group)] = join_last_lines(found[id(group)], depth_of, amount_depth)
    for axis, hints in (layout or {}).items():
        if (levels_by_sum := quirk(hints, 'sum_levels')) is not None:
            levels_by_sum.module.apply([item for _, ordered, found in all_items for group in ordered
                                       if not group.subject and group.axis == axis for item in found[id(group)]])
    modes = {detail} if isinstance(detail, str) else set(detail.values())
    if not strict:
        modes.add("indent")
    readings = {mode: load_pattern("breakdown", mode) for mode in modes}
    prepared = {mode: reading.prepare(all_items, levels, depth_of) for mode, reading in readings.items()}
    titled = max((i.title_depth for _, ordered, found in all_items for g in ordered if g.subject for i in found[id(g)]
                  if i.level == -1), default=0)
    carried: dict[str, tuple[Item, str | None, list[Glyph]]] = {}
    revision = quirk(document, 'revision_history')
    lines_left: dict[str, tuple[Item, int]] = {}
    histories: dict[str, list] = {}
    paid_last: dict[str, Item] = {}
    waiting_subject: Item | None = None
    owned: set[str] = set()

    def drop_carried_round(entry) -> None:
        if entry is not None and entry[1] is not None and SUPPLEMENT_ROUND.fullmatch(entry[1]):
            unpaid_rounds.extend(entry[2])

    def nameless(project) -> dict:
        return {'kind': 'project code without a name', 'page': project[2][0].page, 'text': project[0]}

    def open_project(group: Group) -> None:
        if group.closing_project is None or id(group) in closed_groups:
            return
        closed_groups.add(id(group))
        if (left := opened_projects.get(group.axis)) is not None:
            unowned.append(nameless(left))
        opened_projects[group.axis] = group.closing_project

    def page_events(logical, ordered, found):
        events = sorted(((subject_row(item, logical)[0] if group.subject else item.anchor,
                          ordered.index(group), item.level or 0, item.anchor, item)
                         for group in ordered for item in found[id(group)]), key=lambda e: e[:4])
        return [e[4] for e in events]

    numbered_names: set[int] = set()
    for _, ordered, found in all_items:
        for group in ordered:
            if group.axis in name_lines:
                for item in found[id(group)]:
                    if item.fixed_anchor is None and (y := name_lines[group.axis].module.anchor(
                            item, lambda line: CODE.fullmatch(normalize(text(line))))) is not None:
                        item.fixed_anchor = y
                        item.indent = item.lines[1][0].x0
                        numbered_names.add(id(item))
    join_page_tails(all_items)
    closing_headings = closing_department_headings([item for entry in all_items for item in page_events(*entry)], layout)
    for logical, ordered, found in all_items:
        events = sorted(((subject_row(item, logical)[0] if group.subject else item.anchor,
                          ordered.index(group), item.level or 0, item.anchor, item)
                         for group in ordered for item in found[id(group)]), key=lambda e: e[:4])
        events = [(e[0], e[1], e[4]) for e in events]
        headings = heading_names(logical)
        subject_depth = max((g.levels or len(g.bands) for g in ordered if g.subject), default=3) \
            + (titled if any(title_shift(g) for g in ordered if g.subject) else 0)
        if ((document or {}).get('hierarchy') or {}).get('subject', {}).get('fourth_level_axis'):
            subject_depth = min(subject_depth, 3)
        row = None
        opening = logical.reprints
        fresh = True
        page_axes: set[str] = set()
        digit_set = quirk(document, 'digit_set_codes')
        joined = quirk(document, 'joined_repeated_codes')
        codeless_items = document_quirk('codeless_column_items')
        headings_alone = [g for g in ordered if not g.subject and g.closing_project is not None and not found[id(g)]]
        for event_index, (_, _, item) in enumerate(events):
            above = detail_groups.get(item.group.axis)
            detail_groups[item.group.axis] = item.group
            if above is not None and above is not item.group and above.closing_department is not None:
                opened_departments[item.group.axis] = above.closing_department
            if above is not None and above is not item.group:
                open_project(above)
            for group in [g for g in headings_alone if g.axis == item.group.axis and ordered.index(g) < ordered.index(item.group)]:
                headings_alone.remove(group)
                open_project(group)
            if item.opened_department is not None:
                opened_departments[item.group.axis] = item.opened_department
            if not item.group.subject and item.role in ('node', 'note') and row is not None \
                    and (row[0].depth < subject_depth or item.code is None or transfer_note(item)) and id(item) not in numbered_names \
                    and (row[1] - .5 <= item.anchor <= row[2] + .5
                         or (transfer_note(item) and row[1] - .5 <= item.anchor)) \
                    and not (id(item) in column_amount_items and codeless_items is not None) \
                    and (not item.amounts or (kind_of(item.name, words=True) is not None
                                              and not is_plain_name(layout, item))):
                item.role = 'annotation'
            if (item.role in ('node', 'note') and not item.group.subject and stack
                    and normalize(stack[-1].name) == '予備費' and RESERVE_DESTINATION.search(normalize(item.name))):
                item.role = 'annotation'
            if (item.role in ('node', 'note') and not item.group.subject and item.amounts
                    and (layout or {}).get(item.group.axis, {}).get('yen_notes')
                    and all(yen_marked(logical, run) for _, run in item.amounts)):
                item.role = 'annotation'
                item.hint = item.hint or '積算'
                yen_target = next((p for p in reversed(branch.get(item.group.axis, [])) if p is not None), None)
            else:
                yen_target = None
            if item.role == 'annotation':
                target = yen_target or (row[0] if row is not None else (stack[-1] if stack else None))
                notes.append({'kind': 'annotation', 'page': item.page, 'text': item.name,
                              'amounts': [text(r) for _, r in item.amounts]})
                if target is not None:
                    label = normalize(text([g for g in item.glyphs if not any(g in r for _, r in item.amounts)]))
                    over = quirk((layout or {}).get(item.group.axis), 'amount_over_page')
                    yen = bool((layout or {}).get(item.group.axis, {}).get('yen_marked')) and bool(item.amounts) \
                        and all(yen_marked(logical if over is None else over.module.page_of(all_items, run, logical), run)
                                for _, run in item.amounts)
                    for header, run in item.amounts:
                        annotations.append((target, f'{header}／注記／{label}', run, '円' if yen else logical.unit_of(header)))
                    remarks.append({'kind': 'annotation', 'target': target, 'heading': None,
                                    'hint': item.hint or ('充用' if normalize(target.name) == '予備費'
                                                          else '流用' if is_account_code(item.name) else None),
                                    'label': [g for g in item.glyphs if not any(g in r for _, r in item.amounts)],
                                    'runs': [run for _, run in item.amounts], 'unit': '円' if yen else logical.unit})
                continue
            if item.role == 'total':
                notes.append({'kind': 'total', 'page': item.page, 'text': item.name}); continue
            if item.role == 'note':
                notes.append({'kind': 'note', 'page': item.page, 'text': item.name,
                              'amounts': [text(r) for _, r in item.amounts]})
                continue
            if item.group.subject:
                if (fresh and joined is not None and item.role == 'node' and item.code is not None and not item.name
                        and not item.amounts and (again := joined.module.repeated(stack, item)) is not None):
                    item.key, item.role = again.key, 'repeat'
                    repeated_codes.extend(g for g in item.glyphs if re.search(r'[0-9０-９]', g.text))
                    continue
                if item.code is not None and item.role == 'node':
                    opening = False
                elif (opening and item.code is None and item.name and not item.amounts and item.role == 'node'
                      and not prints_row_amounts(item, logical)):
                    again = next((stack[-1] for count in range(1, len(stack) + 1)
                                  if same_heading(''.join(s.name for s in stack[-count:]), item.name)), None)
                    if again is None:
                        again = next((s for s in reversed(stack) if s.name and same_heading(s.name, item.name)), None)
                    if again is not None and digit_set is not None and again.level != item.level:
                        again = None
                    if again is not None:
                        item.key, item.role = again.key, 'repeat'
                        repeated_codes.extend(g for g in item.glyphs if re.search(r'[0-9０-９]', g.text))
                        continue
                if item.role == 'node':
                    opening = False
                depth = item.title_depth if item.level == -1 else item.level + 1 + (titled if title_shift(item.group) else 0)
                previous = stack[depth - 1] if len(stack) >= depth else None
                if (fresh and logical.reprints and previous is not None and item.role == 'node' and item.code is not None
                        and previous.code is not None and normalize(previous.code) == normalize(item.code)
                        and item.name and not repeats(previous, item, logical.ocr)
                        and item.level is not None and 1 <= item.level < len(item.group.bands) - 1):
                    repeated_codes.extend(g for g in item.glyphs[:1] if CODE.match(normalize(g.text)))
                    item.code, item.level, depth = None, item.level + 1, depth + 1
                    previous = stack[depth - 1] if len(stack) >= depth else None
                if previous is None and logical.level_titles is None:
                    previous = next((s for s in stack if s.level == item.level), None)
                if previous is not None and repeats(previous, item, logical.ocr) and not (
                        item.code is None and item.lines and any(q is not None and q.module.marked(item.lines[0])
                                                                 for q in (bracketed, marked_subjects))) and not (
                        between_lines is not None and item.code is None and previous.code is not None
                        and normalize(previous.name or '') != normalize(item.name or '')
                        and prints_row_amounts(item, logical)):
                    item.key = previous.key
                    item.role = 'repeat'
                    shown = next((g for g in item.glyphs[:3] if CODE.match(normalize(g.text))), None)
                    if shown is not None:
                        repeated_codes.append(shown)
                    if item.level == -1 and logical.level_titles is not None:
                        repeated_codes.extend(g for g in logical.outside if any(
                            g.page == r.page and abs(g.y0 - r.y0) < 1 and g.x0 <= r.x0 + .5 and g.x1 >= r.x1 - .5
                            for _, run in item.amounts for r in run))
                    continue
                if not item.name:
                    level = item.level_name or (item.group.bands[item.level].header[-1]
                                                if item.group.mode in ('bands', 'names') else '')
                    item.name = headings.get((level, normalize(item.code or '')), '')
                if depth > len(stack) + 1:
                    unowned.append({'kind': 'subject depth gap', 'page': item.page, 'text': item.name})
                del stack[depth - 1:]
                item.parent = stack[-1] if stack else None
                item.depth = depth
                stack.append(item)
                fresh = False
                branch.clear()
                open_headings.clear()
                summing.clear()
                flushing.clear()
                row = (item, *subject_row(item, logical))
            else:
                first_on_page = item.group.axis not in page_axes
                page_axes.add(item.group.axis)
                if (first_on_page and item.role == 'node' and item.code is not None
                        and quirk((layout or {}).get(item.group.axis), 'repeated_at_top') is not None
                        and not any(i.group.subject and i.page == item.page for i in placed)
                        and (again := next((p for p in branch.get(item.group.axis, [])[:1] if p is not None), None)) is not None
                        and again.code == item.code and normalize(again.name) == normalize(item.name)
                        and [normalize(text(r)) for _, r in again.amounts] == [normalize(text(r)) for _, r in item.amounts]):
                    item.key, item.role = again.key, 'repeat'
                    repeated_codes.extend(g for g in item.glyphs if re.search(r'[0-9０-９]', g.text))
                    continue
                if (first_on_page and item.role == 'node' and item.code is not None and not normalize(item.name or '')
                        and not item.amounts
                        and quirk((layout or {}).get(item.group.axis), 'repeated_code_at_top') is not None
                        and not any(i.group.subject and i.page == item.page for i in placed)
                        and (again := next((p for p in reversed(branch.get(item.group.axis, []))
                                            if p is not None and normalize(p.code or '') == normalize(item.code)), None)) is not None):
                    item.key, item.role = again.key, 'repeat'
                    repeated_codes.extend(g for g in item.glyphs if re.search(r'[0-9０-９]', g.text))
                    continue
                if (item.role == 'node' and item.code is not None and not normalize(item.name or '')
                        and not item.amounts and stack and normalize(stack[-1].code or '') == '0'
                        and quirk((layout or {}).get(item.group.axis), 'bare_code_under_dropped') is not None):
                    item.role = 'repeat'
                    repeated_codes.extend(g for g in item.glyphs if re.search(r'[0-9０-９]', g.text))
                    continue
                ranks = levels[item.group.axis]
                depth = 1 + min(range(len(ranks)), key=lambda i: abs(ranks[i] - item.indent)) if ranks else 1
                mode = detail if isinstance(detail, str) else detail.get(item.group.axis)
                if mode is None:
                    if strict:
                        raise ValueError(f"PDF workflow has no breakdown pattern for axis: {item.group.axis} (page {item.page}: {item.name})")
                    mode = "indent"
                depth = readings[mode].depth(item, depth, shapes.setdefault(item.group.axis, []),
                                             branch.get(item.group.axis, []), anchors.setdefault(item.group.axis, {}),
                                             prepared[mode])
                if item.level is not None:
                    depth = item.level + 1
                elif item.unnumbered_shift:
                    depth = 1 + (min(range(len(ranks)), key=lambda i: abs(ranks[i] - item.indent)) if ranks else 0) + item.unnumbered_shift
                axis = item.group.axis
                if item.name_aligned and item.lines and item.lines[0]:
                    x = item.lines[0][0].x0
                    opened = list(branch.get(axis) or [])
                    level = next((i for i in range(len(opened) - 1, -1, -1) if opened[i] is not None
                                  and opened[i].level_start is not None
                                  and (0 <= x - opened[i].level_start <= item.name_aligned if item.code is None
                                       else abs(x - opened[i].level_start) <= NUMBER_SLACK)), None)
                    if level is not None:
                        level = next(i for i, o in enumerate(opened) if o is opened[level])
                        depth = level + 1
                        item.level_start = opened[level].level_start
                    elif item.code is not None:
                        item.level_start = x
                if item.sums and item.amounts:
                    summing[axis] = [depth, _value(item), 0]
                elif axis in summing:
                    head_depth, total, running = summing[axis]
                    if depth > head_depth:
                        depth += 1
                    elif depth == head_depth and running != total and _value(item) is not None:
                        summing[axis][2] += _value(item)
                        depth += 1
                    else:
                        del summing[axis]
                for other in [a for a in flushing if a != axis]:
                    del flushing[other]
                if id(item) in flush_heads:
                    flushing[axis] = (depth, id(item.group))
                elif axis in flushing:
                    if flushing[axis][1] == id(item.group) and depth >= flushing[axis][0]:
                        depth += 1
                    else:
                        del flushing[axis]
                if id(item) in closing_headings:
                    first = item.lines[0][0]
                    open_headings[axis] = (depth, first.x0 - heading_slack(first))
                elif axis in open_headings:
                    heading_depth, heading_start = open_headings[axis]
                    if (depth < heading_depth or department_heading(item, layout)
                            or item.lines[0][0].x0 < heading_start):
                        del open_headings[axis]
                    else:
                        depth += 1
                open_items = branch.setdefault(item.group.axis, [])
                del open_items[depth - 1:]
                while len(open_items) < depth - 1:
                    open_items.append(open_items[-1] if open_items else None)
                parent = next((p for p in reversed(open_items) if p is not None), None)
                item.parent = parent or (stack[-1] if stack else None)
                item.depth = (parent.depth + 1) if parent is not None else 1
                open_items.append(item)
                if item.parent is None:
                    unowned.append({'kind': 'no subject parent', 'page': item.page, 'text': item.name})
            if item.group.subject and item.code is None and item.name:
                item.name = SUBJECT_MARK.sub('', item.name) or item.name
            if not item.group.subject and (column := quirk((layout or {}).get(item.group.axis), 'department_column')) is not None:
                department_owner = (item.group.axis, id(stack[-1]) if stack else None)
                found_department = column.module.printed(item, logical, column.module.column_of(column.value))
                if found_department is None and column.module.carries(column.value):
                    found_department = departments.get(department_owner)
                departments[department_owner] = found_department
                item.department = found_department
            if not item.group.subject and quirk((layout or {}).get(item.group.axis), 'department_above') is not None:
                department_owner = (item.group.axis, id(stack[-1]) if stack else None)
                if item.depth == 1:
                    if item.group.axis in opened_departments:
                        departments[department_owner], = opened_departments.pop(item.group.axis)
                    item.department = departments.get(department_owner)
            if not item.group.subject and item.name and (
                    wrapped := quirk((layout or {}).get(item.group.axis), 'wrapped_departments')) is not None \
                    and (split := wrapped.module.split(item)) is not None:
                item.name, item.department = split
            if not item.group.subject and item.name and (
                    parenthesized := quirk((layout or {}).get(item.group.axis), 'parenthesized_departments')) is not None \
                    and (split := parenthesized.module.split(item)) is not None:
                item.name, item.department = split
            if not item.group.subject and (staff := quirk((layout or {}).get(item.group.axis), 'staff_counts')) is not None:
                item.name, counted, stripped = staff.module.strip(item, staff.value)
                head_counts += counted
                if stripped is not None:
                    notes.append({'kind': 'head count removal', 'page': item.page, 'text': stripped})
            if not item.group.subject and (counts := quirk((layout or {}).get(item.group.axis), 'trailing_head_counts')) is not None:
                item.name, counted = counts.module.split(item)
                head_counts += counted
            carried_project = None if item.group.subject else opened_projects.pop(item.group.axis, None)
            if item.project is not None and carried_project is not None:
                unowned.append(nameless(carried_project))
            if (project := item.project or carried_project) is not None:
                if item.code is not None:
                    unowned.append({'kind': 'project code without a name', 'page': item.page, 'text': project[0]})
                item.code, item.department, line = project
                if line[0].page == item.page:
                    item.lines.append(line)
            item.key = node_key(item)
            placed.append(item)
            x0, y0, x1, y1 = _bbox(item.glyphs)
            nodes.append({'node_key': item.key, 'parent_node_key': item.parent.key if item.parent else None,
                          'axis_header': item.group.axis, 'depth': item.depth,
                          'level_header': (item.level_name or (item.group.bands[item.level].header[-1]
                                                               if item.group.mode in ('bands', 'names') else None)
                                           if item.group.subject else None),
                          'code_text': item.code, 'name_text': item.name or None, 'physical_page': item.page,
                          'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1, 'department_text': item.department})
        for group in headings_alone:
            if (above := detail_groups.get(group.axis)) is not None:
                open_project(above)
            open_project(group)
        for logical_, ordered_, found_ in [(logical, ordered, found)]:
            for item in (i for g in ordered for i in found[id(g)]):
                if item.role not in ('node', 'repeat') or item.key is None:
                    continue
                suffixed = quirk((layout or {}).get(item.group.axis), 'unit_marked')
                for header, run in item.amounts:
                    marked = (layout or {}).get(item.group.axis, {}).get('yen_marked') and yen_marked(logical, run)
                    amounts.append(_amount(item.key, header, run, '円' if marked else suffixed.value
                                           if suffixed is not None and suffixed.module.marks(logical, run, suffixed.value)
                                           else logical.unit_of(header)))
                for label, run, heading in item.kinds:
                    remarks.append({'kind': 'kind line', 'target': item, 'heading': heading, 'label': label,
                                    'runs': [run], 'unit': logical.unit})
            present = {'／'.join(band.header) for band in logical.bands if band.kind == 'amount'}
            revisions: list[list] = []
            for header_ in [h for h in carried if h not in present]:
                drop_carried_round(carried.pop(header_))
            for header_ in [h for h in paid_last if h not in present]:
                del paid_last[header_]
            middles = {}
            for band in logical.bands:
                if band.kind != 'amount':
                    continue
                sign = None
                carry = carried.pop('／'.join(band.header), None)
                open_lines = lines_left.pop('／'.join(band.header), None)
                stacked = None
                stacked_owner = None
                stacked_label = []
                unpaid = False
                waiting = None
                previous = None
                stacked_lines = Counter()
                if open_lines is not None:
                    stacked_lines[open_lines[0].key] = open_lines[1]
                words_ = [_stacked_word(g) for g in band.words if g.text not in BRACKETS] if band.lines else band.words
                history = histories.pop('／'.join(band.header), None)
                if history is not None:
                    revisions.append([history[0], band.body_top, band.body_top, band.words[0].page if band.words else logical.pages[0], history[1][-1] if history[1] else []])
                breakdown_column = band.header[:1] and band.header[0] in {g.axis for g in ordered if not g.subject}
                for position, line in enumerate(lines(_signed_amounts(words_))):
                    whole = normalize(text(line))
                    reach = max(1, (max(g.y1 for g in line) - min(g.y0 for g in line)) / 2) if revision is not None else 1
                    block = None if breakdown_column else next(
                        (b for b in revisions if b[3] == money_page(line) and b[1] - reach <= line_middle(line) <= b[2] + reach), None)
                    opener = previous[0] if previous is not None else (
                        paid_last.get('／'.join(band.header)) if position == 0 else None)
                    if revision is not None and revision.module.opens(whole) and opener is not None:
                        history = [opener, [], False]
                        revisions.append([opener, line_middle(line), line_middle(line), money_page(line), []])
                        continue
                    if history is not None and (REVISION_LABEL.fullmatch(whole) or whole.strip('()') == '計'):
                        history[1].append(line)
                        history[2] = True
                        revisions[-1][2] = line_middle(line)
                        revisions[-1][4] = line
                        continue
                    waiting_round = history is not None and history[2]
                    bare = whole.strip('()')
                    if (PAREN_AMOUNT.fullmatch(whole) or is_amount(whole)) and (waiting_round or (
                            history is None and block is not None)):
                        target, label = (history[0], history[1][-1]) if history is not None else (block[0], block[4])
                        run = [Glyph(bare, min(g.x0 for g in line), min(g.y0 for g in line), max(g.x1 for g in line),
                                     max(g.y1 for g in line), line[0].page, line[0].offset)]
                        heading = '／'.join(band.header)
                        word = normalize(text(label)) or REVISION_HISTORY
                        annotations.append((target, f'{heading}／注記／{word}', run, logical.unit_of(heading)))
                        remarks.append({'kind': 'annotation', 'target': target, 'heading': None, 'hint': REVISION_HISTORY,
                                        'label': list(label), 'runs': [run], 'unit': logical.unit_of(heading)})
                        if history is not None:
                            revisions[-1][2] = line_middle(line)
                            history[2] = False
                            if normalize(text(label)).strip('()') == '計':
                                history = None
                        continue
                    if history is not None:
                        history = None
                    printed = {}
                    cut = [_leading_amount(g) for g in line]
                    printed.update({id(new): old for new, old in zip(cut, line)})
                    line = cut
                    heading = round_heading(line)
                    if not heading and '／'.join(band.header) in stacking:
                        heading = stacked_heading(line) or amount_kind_heading(line)
                    money = [g for g in line[len(heading):] if is_amount(g.text) or re.fullmatch(r'[0-9,△▲\-]+', g.text)]
                    if heading and money:
                        if unpaid and SUPPLEMENT_ROUND.fullmatch(stacked[0]):
                            unpaid_rounds.extend(stacked_label)
                        cell = _cell(band, sum((g.y0 + g.y1) / 2 for g in heading) / len(heading))
                        stacked = (amount_kind_label(normalize(text(heading))), cell)
                        stacked_label = heading
                        stacked_owner = None
                        unpaid = True
                    if [g.text for g in money] in (['△'], ['▲']):
                        sign = money[0]
                        continue
                    if not money:
                        if band.inline and line and kind_heading(normalize(text(line)), band.header[-1]) is not None:
                            waiting = (kind_heading(normalize(text(line)), band.header[-1]), sum((g.y0 + g.y1) / 2 for g in line) / len(line))
                            continue
                        word = normalize(text(line))
                        if line and STACKED_KIND.fullmatch(word):
                            cell = _cell(band, sum((g.y0 + g.y1) / 2 for g in line) / len(line))
                            if unpaid and SUPPLEMENT_ROUND.fullmatch(stacked[0]):
                                unpaid_rounds.extend(stacked_label)
                            stacked = (word, cell) if '／'.join(band.header) in stacking or SUPPLEMENT_ROUND.fullmatch(word) else None
                            stacked_label = line
                            stacked_owner = owner(line, band, ordered, found, owners, ocr=logical.ocr, name_line=name_lines, middles=middles)
                            unpaid = stacked is not None
                        continue
                    if sign is not None and money[0].y0 - sign.y0 < 14 and not money[0].text.startswith(('△', '▲')):
                        money = [sign] + money
                    sign = None
                    candidate = ''.join(g.text for g in money)
                    if not is_amount(candidate):
                        unowned.append({'kind': 'unreadable amount', 'page': money[0].page, 'text': candidate}); continue
                    target = owner(money, band, ordered, found, owners, ocr=logical.ocr, next_row=amounts_next_row,
                                   name_line=name_lines, middles=middles)
                    if (target is not None and target.group.subject and target.code is None and unpaid and band.rows
                            and stacked_owner is not None and stacked_owner is not target and stacked_owner.group.subject
                            and stacked[1] == _cell(band, sum((g.y0 + g.y1) / 2 for g in money) / len(money))
                            and document_quirk('stacked_subject_owner') is not None):
                        target = stacked_owner
                    if (target is None and amounts_next_row and waiting_subject is not None
                            and _cell(band, money[0].y0)[0] == band.body_top
                            and not any(i.role == 'node' and i.anchor < money[0].y0
                                        for g in ordered if g.subject for i in found[id(g)])):
                        target = waiting_subject
                    if (target is None and band.lines and previous is not None
                            and stacked_lines[previous[0].key] < len(band.lines)
                            and previous[1] == _cell(band, sum((g.y0 + g.y1) / 2 for g in money) / len(money))):
                        target = previous[0]
                    if target is None and stacked is not None and previous is not None:
                        cell = _cell(band, sum((g.y0 + g.y1) / 2 for g in money) / len(money))
                        if stacked[1] == cell and previous[1] == cell:
                            target = previous[0]
                    if (target is None and open_lines is not None and _cell(band, money[0].y0)[0] == band.body_top
                            and stacked_lines[open_lines[0].key] < len(band.lines)
                            and not any(i.role == 'node' and i.anchor < money[0].y0 and i.lines and i.lines[0][0].page == money[0].page
                                        for g in ordered if g.subject for i in found[id(g)])):
                        target = open_lines[0]
                    if target is None and carry is not None and _cell(band, money[0].y0)[0] == band.body_top:
                        cell = _cell(band, money[0].y0)
                        if stacked is not None and stacked[1] == cell:
                            drop_carried_round(carry)
                            target = carry[0]
                        elif carry[1] is not None:
                            if unpaid and SUPPLEMENT_ROUND.fullmatch(stacked[0]):
                                unpaid_rounds.extend(stacked_label)
                            target, stacked, stacked_label = carry[0], (carry[1], cell), carry[2]
                            unpaid = False
                    elif carry is not None:
                        drop_carried_round(carry)
                    carry = None
                    if (target is None and stacked is not None
                            and _cell(band, money[0].y0)[0] == band.body_top
                            and (last := paid_last.get('／'.join(band.header))) is not None):
                        target = last
                    if target is not None and target.role == 'total':
                        notes.append({'kind': 'total amount', 'page': money[0].page, 'text': candidate,
                                      'header': '／'.join(band.header), 'unit': logical.unit_of('／'.join(band.header)), 'label': target.name,
                                      'box': _bbox([printed.get(id(g), g) for g in money])})
                        previous = (target, _cell(band, sum((g.y0 + g.y1) / 2 for g in money) / len(money)))
                        continue
                    if target is None or target.key is None:
                        record = {'kind': 'amount without row', 'page': money[0].page, 'text': candidate,
                                  'header': '／'.join(band.header)}
                        unowned.append(record)
                        centre = sum((g.y0 + g.y1) / 2 for g in money) / len(money)
                        if stacked is None or stacked[1] != _cell(band, centre):
                            unowned_runs.append((record, money))
                        continue
                    header = '／'.join(band.header)
                    own_kind = False
                    waiting_kind = False
                    if band.inline:
                        word = normalize(''.join(g.text for g in line if g not in money and g.text not in SIGNS))
                        kind = kind_heading(word, band.header[-1]) if word else None
                        if kind is None and band.inline_free and word:
                            kind = word
                        own_kind = kind is not None
                        if kind is None and not word and waiting is not None \
                                and 0 < sum((g.y0 + g.y1) / 2 for g in money) / len(money) - waiting[1] <= 2.2 * (money[0].y1 - money[0].y0):
                            kind = waiting[0]
                            waiting_kind = True
                        waiting = None
                        if kind is None and not word and is_amount_kind(band.header[-1]):
                            kind = band.header[-1]
                        if kind is None:
                            unowned.append({'kind': 'amount without kind', 'page': money[0].page, 'text': candidate,
                                            'header': header})
                            previous = (target, _cell(band, sum((g.y0 + g.y1) / 2 for g in money) / len(money)))
                            continue
                        header = '／'.join(band.header) if kind == band.header[-1] else \
                            '／'.join((band.header if band.inline_free else band.header[:-1]) + (kind,))
                    if band.lines:
                        index = stacked_lines[target.key]
                        name = target.lines[0][0] if target.lines and target.lines[0] else None
                        middle = sum((g.y0 + g.y1) / 2 for g in money) / len(money)
                        paren = [i for i, heading in enumerate(band.lines) if _parenthesized(heading)]
                        if paren and len(paren) == 1 and _bracketed_amount(band, money):
                            index = paren[0]
                        elif paren and len(paren) == len(band.lines) - 1 and not _bracketed_amount(band, money):
                            index = next(i for i in range(len(band.lines)) if i not in paren)
                        elif name is not None and name.page == money[0].page:
                            step = band.line_pitch or .82 * (name.y1 - name.y0)
                            if index < len(band.lines):
                                index = min(max(index, round((middle - (name.y0 + name.y1) / 2) / step)), len(band.lines) - 1)
                        stacked_lines[target.key] = index + 1
                        if index >= len(band.lines):
                            unowned.append({'kind': 'amount past the stacked lines', 'page': money[0].page,
                                            'text': candidate, 'header': header})
                            continue
                        header = '／'.join(band.header[:-1] + (band.lines[index],))
                    carried_unit = None
                    if (tagged := document_quirk('carry_kind_words')) is not None and not band.inline and not band.lines:
                        word = normalize(''.join(g.text for g in line if g not in money and g.text not in SIGNS))
                        if (kind_header := tagged.module.heading(band.header, word)) is not None:
                            carried_unit, header = logical.unit_of(header), kind_header
                    y = sum((g.y0 + g.y1) / 2 for g in money) / len(money)
                    if unpaid and stacked[1] != _cell(band, y) and SUPPLEMENT_ROUND.fullmatch(stacked[0]):
                        unpaid_rounds.extend(stacked_label)
                        unpaid = False
                    if stacked is not None and stacked[1] == _cell(band, y) \
                            and not (own_kind and is_amount_kind(stacked[0])) \
                            and not waiting_kind \
                            and not header.endswith(f'／{stacked[0]}'):
                        header = f'{header}／{stacked[0]}'
                        unpaid = False
                        if SUPPLEMENT_ROUND.fullmatch(stacked[0]):
                            remarks.append({'kind': 'kind line', 'target': target, 'heading': header, 'label': stacked_label,
                                            'runs': [money], 'unit': logical.unit_of(header)})
                    amounts.append(_amount(target.key, header, money, carried_unit or logical.unit_of(header)))
                    if target.role == 'repeat' and not target.group.subject:
                        repeated_codes.extend(money)
                    owned.add(target.key)
                    previous = (target, _cell(band, y))
                if history is not None:
                    histories['／'.join(band.header)] = history
                if (band.lines and previous is not None and previous[1][1] >= band.body_bottom - .5
                        and stacked_lines[previous[0].key] < len(band.lines)):
                    lines_left['／'.join(band.header)] = (previous[0], stacked_lines[previous[0].key])
                if previous is not None:
                    paid_last['／'.join(band.header)] = previous[0]
                else:
                    paid_last.pop('／'.join(band.header), None)
                drop_carried_round(carry)
                if unpaid and previous is not None and stacked[1] == previous[1]:
                    carried['／'.join(band.header)] = (previous[0], stacked[0], stacked_label)
                else:
                    if unpaid and SUPPLEMENT_ROUND.fullmatch(stacked[0]):
                        unpaid_rounds.extend(stacked_label)
                    if previous is not None and previous[1][1] >= band.body_bottom - .5:
                        carried['／'.join(band.header)] = (previous[0], None, [])
            if amounts_next_row:
                subjects = [i for g in ordered if g.subject for i in found[id(g)] if i.role == 'node' and i.key is not None]
                last = max(subjects, key=lambda i: i.anchor, default=None)
                waiting_subject = last if last is not None and last.key not in owned and not last.amounts else None
    for entry in carried.values():
        drop_carried_round(entry)
    for target, header, run, unit in annotations:
        amounts.append(_amount(target.key, header, run, unit))
    marked = []
    for remark in remarks:
        cursor = remark['target']
        while cursor is not None and not cursor.group.subject:
            cursor = cursor.parent
        if cursor is None or cursor.key is None or remark['target'].key is None:
            continue
        marked.append({'kind': remark['kind'], 'node_key': remark['target'].key, 'parent_node_key': cursor.key,
                       'heading': remark['heading'], 'label': remark['label'], 'runs': remark['runs'],
                       'unit': remark['unit'], 'hint': remark.get('hint')})
    nest_by_rows(nodes, placed, layout)
    for group in detail_groups.values():
        open_project(group)
    unowned.extend(nameless(project) for project in opened_projects.values())
    repeated_amounts = repeated_parent_rows(nodes, amounts, unowned, unowned_runs)
    if (cells := document_quirk('repeated_breakdown_cells')) is not None:
        repeated_amounts += cells.module.take(nodes, amounts)
    for settings in (layout or {}).values():
        if (staff := quirk(settings, 'staff_counts')) is not None:
            staff.module.check_applied_rules(staff.value, notes)
    return Built(nodes, _dedupe(amounts, unowned), unowned, notes, marked, skipped, repeated_codes, repeated_amounts, unpaid_rounds,
                 head_counts)


def nest_by_rows(nodes: list[dict], placed: list[Item], layout: dict | None) -> None:
    for axis, hints in (layout or {}).items():
        if (under := quirk(hints, 'under')) is not None:
            under.module.nest(nodes, placed, axis, under.value)


def judged_roles(judge, group: Group, margins: set[int] | None) -> dict[int, str]:
    entries = entries_of(group, margins)
    labelled = [e for e in entries if e[0]]
    if not labelled:
        return {}
    heights = sorted(g.y1 - g.y0 for e in labelled for g in e[0])
    char = heights[len(heights) // 2] or 9
    left = min(e[0][0].x0 for e in labelled)
    right = group.bands[-1].x1
    features = []
    for index, (label, money, code, name) in enumerate(entries):
        if not label:
            continue
        features.append({'id': f'L{index}', 'text': normalize(text(label)), 'code': code,
                         'indent': round((label[0].x0 - left) / char),
                         'amount': normalize(text(money[-1])) if money else None,
                         'amount_inset': round((right - money[-1][-1].x1) / char) if money else None})
    return {int(key[1:]): role for key, (role, _) in judge(features).items()}


def within_row(logical: Logical, previous: Item, item: Item) -> bool:
    edge = max(b.x1 for b in previous.group.bands)
    y = previous.anchor
    beside = [b for b in logical.bands if b.kind == 'amount' and b.x0 >= edge - 3 and b.body_top < y < b.body_bottom]
    if not beside:
        return False
    top, bottom = _cell(min(beside, key=lambda b: b.x0), y)
    return item.y0 >= previous.y1 and top - .5 <= item.y0 and item.y1 <= bottom + .5


LABELLED = re.compile(r'[一-龥ぁ-んァ-ヶ]')


def prints_row_amounts(item: Item, logical: Logical) -> bool:
    first = item.lines[0] if item.lines else item.glyphs
    if item.lines and document_quirk('amounts_between_name_lines') is not None:
        first = [g for line in item.lines for g in line]
    top, bottom = min(g.y0 for g in first), max(g.y1 for g in first)
    own = []
    for band in sorted((b for b in logical.bands if b.x0 >= item.group.x1 - .5 and b.kind is not None), key=lambda b: b.x0):
        if band.kind != 'amount':
            break
        own.append(band)
    row = [glyph for band in own for glyph in band.words
           if glyph.page == item.page and top <= (glyph.y0 + glyph.y1) / 2 <= bottom]
    if any(LABELLED.search(re.sub(r'[円千万億]', '', normalize(glyph.text))) for glyph in row):
        return False
    return any(is_amount(glyph.text) for glyph in row)


def subject_row(item: Item, logical: Logical) -> tuple[float, float]:
    y = item.anchor
    cells = [_cell(b, y) for b in logical.bands if b.kind == 'amount' and b.body_top < y < b.body_bottom]
    cells = [c for c in cells if c[1] - c[0] <= 80]
    return min(cells, key=lambda c: c[1] - c[0]) if cells else (y - 4, y + 4)


def _bbox(glyphs: list[Glyph]) -> tuple[float, float, float, float]:
    boxes = [g.original for g in glyphs]
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def header_phase(header: str) -> str | None:
    parts = header.split('／')
    for start in range(len(parts)):
        phase = amount_phase('／'.join(parts[start:]), 'settlement', '科目', None)
        if phase:
            return phase
    return None


def repeated_parent_rows(nodes: list[dict], amounts: list[dict], unowned: list[dict],
                         runs: list[tuple[dict, list[Glyph]]]) -> list[Glyph]:
    if not runs:
        return []
    subject = {n['node_key'] for n in nodes if n['axis_header'] == '科目'}
    rows: dict[tuple, list] = defaultdict(list)
    for record, run in runs:
        x0, y0, x1, y1 = _bbox(run)
        rows[record['page'], round((y0 + y1) / 2)].append((record, run, y0))
    repeated: list[Glyph] = []
    for (page, _), row in rows.items():
        matched = []
        for record, run, y0 in row:
            phase = header_phase(record['header'])
            above = [a for a in amounts if a['node_key'] in subject and a['physical_page'] == page
                     and (a['header_path'] == record['header']
                          or (phase is not None and header_phase(a['header_path']) == phase))
                     and a['y1'] is not None and a['y1'] <= y0 + 1]
            if not above:
                above = [a for a in amounts if a['node_key'] in subject and a['physical_page'] == page - 1
                         and (a['header_path'] == record['header']
                              or (phase is not None and header_phase(a['header_path']) == phase))
                         and a['y1'] is not None]
            nearest = max(above, key=lambda a: a['y1'], default=None)
            same = nearest is not None and normalize(nearest['amount_text']) == normalize(record['text'])
            matched.append(same)
        if all(matched):
            for record, run, _ in row:
                repeated += run
                unowned.remove(record)
    return repeated


def yen_marked(logical: Logical, run: list[Glyph]) -> bool:
    last = run[-1]
    middle = (last.y0 + last.y1) / 2
    for band in logical.bands:
        for glyph in band.words:
            if glyph.page != last.page or abs((glyph.y0 + glyph.y1) / 2 - middle) > 1.5:
                continue
            shown = normalize(glyph.text)
            if shown.endswith('円') and abs(glyph.x0 - last.x0) <= .5 and shown[:-1].endswith(normalize(last.text)):
                return True
            if shown == '円' and 0 <= glyph.x0 - last.x1 <= 3:
                return True
    return False


def _amount(key: str, header: str, run: list[Glyph], unit: str | None) -> dict:
    x0, y0, x1, y1 = _bbox(run)
    return {'node_key': key, 'header_path': header, 'amount_text': ''.join(g.text for g in run),
            'unit_text': unit, 'physical_page': run[0].page, 'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1}


def _dedupe(amounts: list[dict], unowned: list[dict]) -> list[dict]:
    seen: dict[tuple, dict] = {}
    for amount in amounts:
        identity = (amount['node_key'], amount['header_path'])
        if identity in seen:
            if normalize(seen[identity]['amount_text']) != normalize(amount['amount_text']):
                unowned.append({'kind': 'conflicting amount', 'page': amount['physical_page'],
                                'text': f"{seen[identity]['amount_text']} / {amount['amount_text']}",
                                'header': amount['header_path'],
                                'sources': [{k: source[k] for k in ('physical_page', 'amount_text', 'unit_text',
                                                                   'x0', 'y0', 'x1', 'y1')}
                                            for source in (seen[identity], amount)]})
            continue
        seen[identity] = amount
    return list(seen.values())
