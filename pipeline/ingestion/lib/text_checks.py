from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher
from functools import cached_property, lru_cache
from pathlib import Path
import re
import time
from typing import Callable
import unicodedata

AGREED_KINDS = frozenset({'総括', '数量表', '歳入の説明', '財源内訳'})
SYMBOLS = frozenset('〇○◎●◯・･…‥.．,，、。:：;；()（）[]［］【】「」『』〔〕<>＜＞-－―—‐−_＿|｜/／~〜～△▲*＊※#＃=＝"\'`')
TOP_MARGIN = .1
BOTTOM_MARGIN = .08
PAGE_NUMBER = re.compile(r'^[-‐－―(（]*[0-9]+[-‐－―)）]*(?:[-‐－―][0-9]+[-‐－―]*)?頁?$')
FRAME_WORDS = re.compile(r'単位|予算|決算|明細書|説明書|会計|附属書|ページ|頁|歳出|歳入')


def _frame_word_split(before: str, after: str) -> bool:
    before = re.sub(r'[-‐－―(（]*[0-9]+[-‐－―)）]*$', '', before)
    joined = before + after
    return any(match.start() < len(before) < match.end() for match in FRAME_WORDS.finditer(joined))
UNIT_CHARS = frozenset('千円')
UNIT_WORDS = ('百万円', '千円', '円', '単位')
TOTAL_WORDS = ('歳出合計', '歳入合計', '合計')
FUNDING_HEADING = re.compile(r'財源内訳|特定財源|一般財源|地方債|[国都道府県]+(?:庫)?支出金')
HEADING_SHARE = .85
FUNDING_LINE_SHARE = .5
CELL_GAP = 6.
FUNDING_GAP = 2.
FUNDING_READ_SHARE = .2
PROSE_MARKS = frozenset('、。')
ROW_GAP = 1.
AMOUNT_TEXT = re.compile(r'[0-9,.△▲()（）円千]+')
NEXT_PAGES = 2
NEXT_PAGE_TOP = .35
QUANTITY = re.compile(r'.*[0-9][0-9,]*(?:人|名)|.*×.*')
LEVEL_MARKS = frozenset('第款項目節')
HEADING_WORDS = (
    '本年度予算額', '前年度予算額', '当初予算額', '補正予算額', '予算現額', '支出済額', '収入済額', '調定額', '不用額',
    '予算額', '決算額', '比較', '増減', '財源内訳', '特定財源', '一般財源', '国庫支出金', '都支出金', '道支出金',
    '府支出金', '県支出金', '地方債', 'その他', '区分', '金額', '説明', '備考', '科目', '名称', '番号', '款', '項', '目',
    '節', '千円', '円', '本年度', '前年度', '繰越', '流用', '充用', '翌年度', '事業', '内容', '摘要', '所属', '課',
    '支出負担行為額', '未済額', '執行率', '割合', '構成比', '計上', '当初', '補正', '継続費', '予備費', '支出', '及び',
    '繰越事業費', '繰越額', '現額', '逓次', '明許', '事故', '一部', '計', '歳出', '歳入', '予算', '流計', '比', '較', '減', '△',
    '主管', '財源', '主', '管', '事業名', '所属名', '事業説明', '単位', '内訳', '科', '増減率', '充当')


@dataclass(eq=False, slots=True)
class Char:
    page: int
    x: float
    y: float
    height: float
    char: str
    width: float = 0.


class PageChars(list):
    @cached_property
    def _by_y(self) -> tuple[list[int], list[float]]:
        order = sorted(range(len(self)), key=lambda index: self[index].y)
        return order, [self[index].y for index in order]

    @cached_property
    def lines(self) -> list[list[Char]]:
        return _lines(self)

    @cached_property
    def tallest(self) -> float:
        return max((c.height for c in self), default=0.)

    @cached_property
    def letters(self) -> set[str]:
        return {c.char for c in self}

    def between(self, top: float, bottom: float) -> list[Char]:
        order, heights = self._by_y
        return [self[index] for index in sorted(order[bisect_left(heights, top):bisect_right(heights, bottom)])]


def _longest_first(word: str) -> tuple[int, str]:
    return -len(word), word


class Words:
    def __init__(self, first_pages: dict[str, int]):
        self._by_first = defaultdict(list)
        for rank, word in enumerate(sorted(first_pages, key=_longest_first)):
            self._by_first[word[0]].append((rank, word, first_pages[word]))

    def among(self, text: str, page: int) -> list[str]:
        found = [entry for first in set(text) for entry in self._by_first.get(first, ()) if entry[2] <= page]
        return [word for _, word, _ in sorted(found)]


MARKS = '\uff9e\uff9f\u3099\u309a'


@lru_cache(maxsize=2 ** 16)
def _parts(raw: str) -> tuple[tuple[int, str], ...]:
    clusters: list[tuple[int, str]] = []
    for index, char in enumerate(raw):
        if clusters and (unicodedata.combining(char) or char in MARKS):
            clusters[-1] = (clusters[-1][0], clusters[-1][1] + char)
        else:
            clusters.append((index, char))
    return tuple((index, part) for index, cluster in clusters for part in unicodedata.normalize('NFKC', cluster)
                 if not part.isspace())


def chars_of(page: int, word_box, text: str) -> list[Char]:
    x0, y0, x1, y1 = word_box
    raw = str(text)
    width = (x1 - x0) / max(len(raw), 1)
    return [Char(page, x0 + (index + .5) * width, (y0 + y1) / 2, y1 - y0, part, width) for index, part in _parts(raw)]


@lru_cache(maxsize=2 ** 16)
def _normalized(text: str) -> str:
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', text))


def normalized(text) -> str:
    return _normalized(str(text or ''))


def _inside(char: Char, box, tolerance: float = 1.) -> bool:
    x0, y0, x1, y1 = box
    return x0 - tolerance <= char.x <= x1 + tolerance and y0 - tolerance <= char.y <= y1 + tolerance


def _over(upper: list[Char], lower: list[Char]) -> bool:
    return any(abs(a.x - b.x) < .5 * min(a.width, b.width) for a in upper for b in lower)


def _lines(chars: list[Char]) -> list[list[Char]]:
    rows: list[list[Char]] = []
    for char in sorted(chars, key=lambda c: (c.y, c.x)):
        if rows and char.y - rows[-1][-1].y <= ROW_GAP and char.y - rows[-1][0].y <= 2 * ROW_GAP:
            rows[-1].append(char)
        else:
            rows.append([char])
    lines: list[list[Char]] = []
    for row in rows:
        if lines and row[0].y - lines[-1][0].y <= max(lines[-1][0].height, row[0].height, 4.) * .5 and not _over(lines[-1], row):
            lines[-1].extend(row)
        else:
            lines.append(row)
    return [sorted(line, key=lambda c: c.x) for line in lines]


def _reading_order(chars: list[Char]) -> list[Char]:
    return [char for line in _lines(chars) for char in line]


def _regions_on(page: int, regions: list[dict]) -> list[dict]:
    return [region for region in regions if (region.get('page') == page if 'bbox' in region
            else any(first <= page <= last for first, last in region.get('pages', ())))]


def _region_kind(char: Char, regions: list[dict]) -> str | None:
    for region in regions:
        if 'bbox' in region:
            if _inside(char, region['bbox']):
                return region['kind']
            continue
        span = region.get('x_range')
        if span is None or span[0] - 1 <= char.x <= span[1] + 1:
            return region['kind']
    return None


def _residue(text: str, words, digits: bool = False) -> str:
    for word in words:
        text = text.replace(word, '')
    return ''.join(c for c in text if c not in SYMBOLS and c not in LEVEL_MARKS and not (digits and c.isdigit()))


def _headed(text: str, words, share: float = HEADING_SHARE) -> bool:
    return len(_residue(text, words)) <= (1 - share) * len(text)


def _claim(candidates: list[Char], text: str, claimed: set) -> list[str]:
    printed = ''.join(c.char for c in candidates)
    if (at := printed.find(text)) >= 0:
        claimed.update(candidates[at:at + len(text)])
        return []
    left, end = [], 0
    for block in SequenceMatcher(None, printed, text, autojunk=False).get_matching_blocks():
        claimed.update(candidates[block.a:block.a + block.size])
        if block.b > end:
            left.append(text[end:block.b])
        end = block.b + block.size
    return left


def _cells(line: list[Char], gap: float = CELL_GAP) -> list[list[Char]]:
    cells: list[list[Char]] = []
    for char in line:
        if cells and (char.x - cells[-1][-1].x <= gap * max(char.height, 4.)
                      or AMOUNT_TEXT.fullmatch(char.char) and char.char not in '()（）'):
            cells[-1].append(char)
        else:
            cells.append([char])
    return cells


def _printed_near(chars: PageChars, node: dict, text: str, claimed: set, own: set[Char]) -> bool:
    if not chars.letters.issuperset(text):
        return False
    height = max(chars.tallest, 4.)
    rows = [line for line in chars.lines if node['y0'] - 1.5 * height <= line[0].y <= node['y1'] + 2.5 * height]
    beside = [cell for line in rows for cell in _cells(line)
              if cell[-1].x >= node['x0'] - height and cell[0].x <= node['x1'] + CELL_GAP * height]
    shared = False
    for cell in beside:
        for run in ([c for c in cell if c not in claimed], cell):
            at = ''.join(c.char for c in run).find(text)
            if at < 0:
                continue
            if any(c in claimed for c in run[at:at + len(text)]):
                shared = shared or len(text) > 1 and own.isdisjoint(run[at:at + len(text)])
                break
            claimed.update(run[at:at + len(text)])
            return True
    return shared


def _claim_department(chars: PageChars, node: dict, text: str, claimed: set) -> bool:
    near = [c for c in chars.between(node['y0'] - 60, node['y1'] + 60) if c not in claimed]
    return bool(_contiguous(near, text, claimed) or _contiguous(near, text.replace('・', ''), claimed))


def _texts(chars: list[Char]) -> list[str]:
    lines = _lines(chars)
    return [''.join(c.char for c in run)
            for run in [*lines, *_columns(chars), *(a + b for a, b in zip(lines, lines[1:]))]]


def _printed_on_next_page(by_page: dict, node: dict, text: str, claimed: set, page_sizes: dict) -> bool:
    for page in range(node['physical_page'] + 1, node['physical_page'] + NEXT_PAGES + 1):
        if page not in by_page or not by_page[page].letters.issuperset(text):
            continue
        height = page_sizes.get(page, (0., 0.))[1]
        top = [c for c in by_page[page] if c not in claimed and c.y < height * NEXT_PAGE_TOP]
        lines = _lines(top)
        under = [run for line in lines
                 if (run := [c for c in line if node['x0'] - 1 <= c.x <= node['x1'] + c.height])]
        for start in range(len(under)):
            run: list[Char] = []
            for cell in under[start:]:
                run = [*run, *cell]
                if not text.startswith(''.join(c.char for c in run)):
                    break
                if len(run) == len(text):
                    claimed.update(run)
                    return True
        if len(text) < 2:
            continue
        for line in lines:
            if ''.join(c.char for c in line).startswith(text):
                claimed.update(line[:len(text)])
                return True
            for cell in _cells(line):
                if ''.join(c.char for c in cell) == text:
                    claimed.update(cell)
                    return True
    return False


def _funding_column(lines: list[list[Char]], words) -> tuple[float, float] | None:
    texts = [(''.join(c.char for c in line), line) for line in lines]
    found = [(match.group(), line[match.start():match.end()]) for text, line in texts
             if _headed(text, words, FUNDING_LINE_SHARE) for match in FUNDING_HEADING.finditer(text)]
    if len({text for text, _ in found}) < 2:
        return None
    chars = [c for _, run in found for c in run]
    slack = max(c.height for c in chars)
    return min(c.x for c in chars) - slack, max(c.x for c in chars) + slack


def _overlap(a: tuple[float, float], b: tuple[float, float]) -> float:
    return (min(a[1], b[1]) - max(a[0], b[0])) / max(min(a[1] - a[0], b[1] - b[0]), 1.)


def _funding_columns(above: dict[int, list[list[Char]]], nodes: list[dict], words) -> dict[int, tuple[float, float]]:
    columns = {page: column for page, lines in above.items() if (column := _funding_column(lines, words))}
    read = {node['physical_page'] for node in nodes if (column := columns.get(node['physical_page']))
            and _overlap((node['x0'], node['x1']), column) > .5}
    found = {}
    for page, column in columns.items():
        alike = {other for other, across in columns.items() if _overlap(column, across) > .5}
        if page not in read and len(alike & read) <= FUNDING_READ_SHARE * len(alike):
            found[page] = column
    return found


def _funding_chars(line: list[Char], column: tuple[float, float] | None) -> set[Char]:
    if column is None:
        return set()
    cells: list[list[Char]] = []
    for char in line:
        if cells and char.x - cells[-1][-1].x <= FUNDING_GAP * max(char.height, 4.):
            cells[-1].append(char)
        else:
            cells.append([char])
    return {c for cell in cells if sum(column[0] <= c.x <= column[1] for c in cell) > .5 * len(cell) for c in cell}


def _printed_run(chars: list[Char]) -> dict:
    return {'page': chars[0].page, 'text': ''.join(c.char for c in chars),
            'x0': min(c.x - c.width / 2 for c in chars), 'y0': min(c.y - c.height / 2 for c in chars),
            'x1': max(c.x + c.width / 2 for c in chars), 'y1': max(c.y + c.height / 2 for c in chars)}


def _contiguous(chars: list[Char], text: str, claimed: set) -> int:
    if not {c.char for c in chars}.issuperset(text):
        return 0
    lines = _lines(chars)
    runs = [*lines, *_columns(chars), *(a + b for a, b in zip(lines, lines[1:])),
            *(a + b + c for a, b, c in zip(lines, lines[1:], lines[2:]))]
    for run in runs:
        at = ''.join(c.char for c in run).find(text)
        if at >= 0:
            claimed.update(run[at:at + len(text)])
            return len(text)
    return 0


def _columns(chars: list[Char]) -> list[list[Char]]:
    columns: list[list[Char]] = []
    for char in sorted(chars, key=lambda c: (c.x, c.y)):
        if columns and abs(columns[-1][0].x - char.x) <= max(char.height, 4.) * .6:
            columns[-1].append(char)
        else:
            columns.append([char])
    return [sorted(column, key=lambda c: c.y) for column in columns]


def _observed_name(rules, name, code, y0):
    if not rules:
        return name
    rules = [rule for rule in rules if not rule[0] or rule[0] == code] or rules
    near = [(abs(y - y0), observed) for _, y, observed in rules if y is not None]
    if near and min(near)[0] <= 3:
        return min(near)[1]
    return rules[-1][2]


def conserve(chars: list[Char], nodes: list[dict], amounts: list[dict], *, page_sizes: dict[int, tuple[float, float]],
             regions: list[dict] = (), corrections: list[dict] = (), headings: list[str] = (), agreed: set[str] = frozenset(),
             respell: Callable[[int, str], str] | None = None, limit: int = 40) -> dict:
    started = time.perf_counter()
    by_page = defaultdict(PageChars)
    same: dict[tuple, Char] = {}
    for char in chars:
        by_page[char.page].append(same.setdefault((char.page, char.x, char.y, char.height, char.char, char.width), char))
    claimed: set[Char] = set()
    unread: list[tuple[dict, str, list[str], str, set[Char]]] = []
    departments: list[tuple[dict, str]] = []
    invented = Counter()
    invented_examples = []
    corrected = {}
    for rule in corrections:
        if rule.get('corrected_name') is None:
            continue
        corrected.setdefault((rule.get('page'), normalized(rule.get('corrected_name'))), []).append(
            (normalized(rule.get('corrected_code', rule.get('code'))), rule.get('y'), normalized(rule.get('observed_name'))))
    placed = [n for n in nodes if n.get('physical_page') in by_page and n.get('x0') is not None]
    amounts = [a for a in amounts if a.get('physical_page') in by_page and a.get('x0') is not None]
    for node in sorted(placed, key=lambda n: (n['physical_page'], n['y0'], n['x0'])):
        page = node['physical_page']
        name = normalized(node.get('name_text'))
        code = normalized(node.get('code_text'))
        name = _observed_name(corrected.get((page, name)), name, code, node['y0'])
        if not code and not name:
            continue
        box = (node['x0'], node['y0'], node['x1'], node['y1'])
        candidates = _reading_order([c for c in by_page[page].between(box[1] - 1., box[3] + 1.)
                                     if _inside(c, box) and c not in claimed])
        if respell:
            for char, spelled in zip(candidates, respell(page, ''.join(c.char for c in candidates)), strict=True):
                char.char = spelled
        left = []
        for part in (code, name):
            if not part:
                continue
            rest = _claim([c for c in candidates if c not in claimed], part, claimed)
            if rest == [part]:
                near = [c for c in by_page[page].between(node['y0'] - 60, node['y1'] + 60) if c not in claimed]
                rest = [] if _contiguous(near, part, claimed) else rest
            left += rest
        if left:
            unread.append((node, code + name, left, ''.join(c.char for c in candidates), {c for c in candidates if c in claimed}))
        department = normalized(node.get('department_text'))
        if department:
            departments.append((node, department))
    for amount in amounts:
        box = (amount['x0'], amount['y0'], amount['x1'], amount['y1'])
        printed = by_page[amount['physical_page']]
        inside = [c for c in printed.between(box[1] - 1., box[3] + 1.) if _inside(c, box)]
        claimed.update(inside)
        if inside:
            step = max(c.height for c in inside)
            claimed.update(c for c in printed.between(box[1] - 2, box[3] + 2)
                           if c.char in UNIT_CHARS and box[2] - 1 <= c.x <= box[2] + 2.5 * step)
    for node, output, left, printed, own in unread:
        page = node['physical_page']
        missing = sum(len(text) for text in left if not _printed_near(by_page[page], node, text, claimed, own)
                      and not _printed_on_next_page(by_page, node, text, claimed, page_sizes))
        if missing:
            invented[page] += missing
            if len(invented_examples) < limit:
                invented_examples.append({'page': page, 'y': round(node['y0'], 1), 'output': output, 'printed': printed})
    page_texts: dict[int, list[str]] = {}
    first_printed: dict[str, int | None] = {}
    for node, department in departments:
        page = node['physical_page']
        if _claim_department(by_page[page], node, department, claimed):
            continue
        for part in department.split('・'):
            if not part or _claim_department(by_page[page], node, part, claimed):
                continue
            if part not in first_printed:
                first_printed[part] = next((number for number in sorted(by_page) if any(
                    part in text for text in page_texts.setdefault(number, _texts(by_page[number])))), None)
            if first_printed[part] is None or first_printed[part] > page:
                invented[page] += len(part)
                if len(invented_examples) < limit:
                    invented_examples.append({'page': page, 'y': round(node['y0'], 1), 'output': part,
                                              'printed': None, 'field': 'department'})
    first_row, last_row = {}, {}
    for item in amounts:
        page = item['physical_page']
        first_row[page] = min(first_row.get(page, item['y0']), item['y0'])
        last_row[page] = max(last_row.get(page, item['y1']), item['y1'])
    labels_on = defaultdict(set)
    subjects = set()
    for node in placed:
        name = normalized(node.get('name_text'))
        labels_on[node['physical_page']].update(x for x in (normalized(node.get('code_text')) + name, name) if x)
        if node.get('level_header') and name:
            subjects.add(name)
    subjects = Words(dict.fromkeys(subjects, 0))
    labels = Words({label: page for page in sorted(labels_on, reverse=True) for label in labels_on[page]})
    loose_lines = {page: _lines([c for c in by_page[page] if c not in claimed]) for page in by_page}
    repeated = Counter()
    for page, lines in loose_lines.items():
        for key in {(round(line[0].y / 4), ''.join(c.char for c in line)) for line in lines}:
            repeated[key] += 1
    often = max(3, .3 * len(by_page))
    heading_words = sorted({normalized(part) for text in [*HEADING_WORDS, *headings] for part in re.split('[／/]', text)
                            if normalized(part)}, key=_longest_first)
    above_lines = {page: [line for line in loose_lines[page] if page in first_row and line[0].y < first_row[page] - 1]
                   for page in by_page}
    funding = _funding_columns(above_lines, placed, heading_words)
    pages = {}
    dropped_examples, dropped_lines = [], []
    rules = Counter()
    for page in sorted(by_page):
        width, height = page_sizes.get(page, (0., 0.))
        counts = {'dropped': 0, 'by_kind': Counter()}
        bottom = max((c.y for c in by_page[page]), default=0.)
        block = ''.join(''.join(c.char for c in line) for line in above_lines[page])
        heading_block = bool(above_lines[page]) and not _residue(block, [*heading_words, *labels.among(block, page)], digits=True)
        lines = loose_lines[page]
        page_regions = _regions_on(page, regions)
        funded = {char for line in lines for char in _funding_chars(line, funding.get(page))}
        if any(char.char in PROSE_MARKS for char in funded):
            funded = set()
        reprinted = set()
        for index, line in enumerate(lines):
            for joined in (lines[index:index + 1], lines[index:index + 2], lines[index:index + 3]):
                text = ''.join(c.char for run in joined for c in run)
                names = subjects.among(text, page)
                if any(name in text for name in names) and not _residue(text, [*names, *UNIT_WORDS], digits=True):
                    reprinted.update(id(run) for run in joined)
                    break
        for index, line in enumerate(lines):
            if ''.join(c.char for c in line).isdigit() and any(
                    id(other) in reprinted and abs(other[0].y - line[0].y) <= 2 * max(line[0].height, 4.)
                    for other in lines[max(index - 2, 0):index + 3]):
                reprinted.add(id(line))
        for index, line in enumerate(lines):
            text = ''.join(c.char for c in line)
            y = line[0].y
            if id(line) in reprinted:
                rules['反復見出し'] += len(line)
                continue
            above = page in first_row and y < first_row[page] - 1
            below = page in last_row and y > last_row[page] + 1
            margin = (height and y < height * TOP_MARGIN) or y > bottom - height * BOTTOM_MARGIN
            plain_number = not ''.join(c for c in text if not c.isdigit() and c not in SYMBOLS)
            frame = (margin or above or below) and (PAGE_NUMBER.fullmatch(text) or plain_number) \
                or margin and FRAME_WORDS.search(text) or repeated[(round(y / 4), text)] >= often
            if not frame and margin and index:
                previous = lines[index - 1]
                previous_text = ''.join(c.char for c in previous)
                previous_y = previous[0].y
                previous_above = page in first_row and previous_y < first_row[page] - 1
                previous_below = page in last_row and previous_y > last_row[page] + 1
                previous_margin = (height and previous_y < height * TOP_MARGIN) \
                    or previous_y > bottom - height * BOTTOM_MARGIN
                previous_plain = not ''.join(c for c in previous_text if not c.isdigit() and c not in SYMBOLS)
                previous_frame = (previous_margin or previous_above or previous_below) \
                    and (PAGE_NUMBER.fullmatch(previous_text) or previous_plain) \
                    or previous_margin and FRAME_WORDS.search(previous_text) \
                    or repeated[(round(previous_y / 4), previous_text)] >= often
                frame = previous_frame and 0 < y - previous_y <= 2 * max(previous[0].height, line[0].height, 4.) \
                    and _frame_word_split(previous_text, text)
            if frame:
                rules['頁の枠'] += len(line)
                continue
            if any(word in text for word in TOTAL_WORDS) and not _residue(text, [*TOTAL_WORDS, *UNIT_WORDS], digits=True):
                rules['合計の行'] += len(line)
                continue
            if not _residue(text, heading_words) or (above and (heading_block or _headed(text, heading_words))):
                rules['欄の見出し'] += len(line)
                continue
            if (above or below) and not _residue(text, [*labels.among(text, page), *UNIT_WORDS], digits=True):
                rules['反復見出し'] += len(line)
                continue
            if FUNDING_HEADING.search(text) and not _residue(FUNDING_HEADING.sub('', text), (), digits=True):
                counts['by_kind']['財源内訳'] += len(line)
                continue
            if QUANTITY.fullmatch(text):
                counts['by_kind']['数量表'] += len(line)
                continue
            kept = []
            for char in line:
                kind = _region_kind(char, page_regions) or ('財源内訳' if char in funded else None)
                if kind in AGREED_KINDS or kind in agreed:
                    counts['by_kind'][kind] += 1
                elif char.char in SYMBOLS or char.char in LEVEL_MARKS:
                    rules['記号'] += 1
                else:
                    kept.append((char, kind))
            if kept:
                counts['dropped'] += len(kept)
                if not any(kind for _, kind in kept):
                    letters = {char for char, _ in kept}
                    dropped_lines += [_printed_run(run) for run in _cells(line, FUNDING_GAP) if letters.intersection(run)]
                if len(dropped_examples) < limit:
                    dropped_examples.append({'page': page, 'y': round(y, 1), 'text': ''.join(c.char for c, _ in kept),
                                             'kinds': sorted({k for _, k in kept if k})})
        pages[page] = {'dropped': counts['dropped'], 'invented': invented[page], 'by_kind': dict(counts['by_kind'])}
    totals = {'chars': len(chars), 'dropped': sum(p['dropped'] for p in pages.values()),
              'invented': sum(p['invented'] for p in pages.values()),
              'by_kind': dict(sum((Counter(p['by_kind']) for p in pages.values()), Counter())), 'rules': dict(rules)}
    return {'totals': totals, 'pages': pages, 'dropped_examples': dropped_examples,
            'invented_examples': invented_examples, 'dropped_lines': dropped_lines, 'elapsed': time.perf_counter() - started}


def scanned_chars(source: dict, options: dict) -> tuple[list[Char], dict[int, tuple[float, float]], list[int]]:
    from ingestion.generic.convert import scope_pages
    from ingestion.generic.patterns import building
    from ingestion.generic.scan import read_pages
    from ingestion.generic.workflow import effective_settings
    with building(options.get('workflow')):
        selected = scope_pages(source, options['account'], options.get('pages'))
        settings = effective_settings(source, options, text_pdf=False)
        printed = source.pop('read_pages', None) or read_pages(source, options, settings, selected)[0]
    chars = [char for page in printed for word in page.words
             for char in chars_of(page.number, (word.x0, word.y0, word.x1, word.y1), word.text)]
    return chars, {page.number: (page.width, page.height) for page in printed}, sorted(selected)


def statement_chars(source: dict, options: dict) -> tuple[list[Char], dict[int, tuple[float, float]], list[int]]:
    import gzip
    import json
    from ingestion.fiscal.layouts.settlement_statement.convert import corrected, ocr_boxes
    from ingestion.lib.pdf_rules import detect
    pages = [p for first, last in source['scope'][0]['pages'] for p in range(first, last + 1)]
    chars, sizes = [], {}
    for ocr in source['ocr']:
        observation = json.loads(gzip.decompress(Path(ocr['path']).read_bytes()))
        observation, _, changed = corrected(observation, options.get('name_corrections', ()))
        for page in observation['pages']:
            number = page['page_number']
            if number not in pages:
                continue
            rules = detect(source['path'], number)
            sizes[number] = (rules.width, rules.height)
            for box in ocr_boxes(observation, page, tuple(rule.position for rule in rules.vertical), changed):
                for piece in box.parts or (box,):
                    chars.extend(chars_of(number, (piece.x0, piece.y0, piece.x1, piece.y1), piece.text))
    return chars, sizes, pages


READINGS = ('text', 'ocr', 'statement')


def printed_chars(source: dict, options: dict, read_pages: list[int] | None = None,
                  reading: str | None = None) -> tuple[list[Char], dict[int, tuple[float, float]], list[int]]:
    reading = reading or ('ocr' if source.get('pdf_type') == 'scan' else 'text')
    if reading not in READINGS:
        raise ValueError(f'読み方 {reading} は数えられない')
    if reading == 'statement':
        return statement_chars(source, options)
    if reading == 'ocr':
        return scanned_chars(source, options)
    from ingestion.generic import mixed, observations
    from ingestion.generic.convert import scope_pages
    from ingestion.generic.observe import cropped, observe
    from ingestion.generic.patterns import building, document_quirk, load as load_pattern
    from ingestion.generic.repair import Report, crop_to_box, drop_invisible
    from ingestion.generic.runtime import page_titles
    from ingestion.generic.layout_settings import load as load_layout
    from ingestion.generic.workflow import effective_settings
    with building(options.get('workflow')):
        pages = (scope_pages(source, options['account'], options.get('pages')) if 'account' in options
                 else sorted(read_pages or ()))
        if not pages:
            raise ValueError('会計の無い変換は、読んだ頁が要る')
        workflow = options.get('workflow') or {}
        settings = options if 'reading' not in workflow else {k: v for k, v in options.items() if k != 'workflow'}
        layout = (effective_settings(source, settings, text_pdf=True) if 'account' in settings or 'workflow' in settings
                  else load_layout(source['target'], source.get('direction', 'expenditure'))) or {}
        ocr = mixed.numbers(source, pages)
        text_pages = [p for p in pages if p not in ocr]
        text_layer = layout.get('text_layer') or {}
        character_map = text_layer.get('character_map')
        repairs = frozenset([*layout.get('repairs', ()), *workflow.get('repairs', ())])
        pdf = Path(source['path'])
        observed = observe(pdf, text_pages, observations.words(source, text_pages), character_map,
                           text_layer.get('stamped_notes'))
        if text_layer.get('crop_box'):
            observed = cropped(pdf, observed, (quirk := document_quirk('left_sheet_crop')) and quirk.module.sheet_of)
        report = Report()
        crop_to_box(pdf, observed, report)
        drop_invisible(pdf, observed, report, repairs, bool(text_layer.get('form_clips')), character_map)
        if 'white_text' in repairs:
            load_pattern('repairs', 'white_text').drop(pdf, observed, report)
        direction = source.get('direction')
        skipped = set()
        if direction and not (layout.get('header') or {}).get('section'):
            titles = page_titles(observed)
            skipped = {number for number, title in titles.items() if title not in (None, direction)}
    chars = [char for page in observed if page.number not in skipped
             for word in page.words for char in chars_of(page.number, (word.x0, word.y0, word.x1, word.y1), word.text)]
    sizes = {page.number: (page.width, page.height) for page in observed}
    return chars, sizes, sorted(ocr)
