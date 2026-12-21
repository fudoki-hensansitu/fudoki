from __future__ import annotations

from dataclasses import dataclass, replace
import re

from ingestion.generic.layout import normalize
from ingestion.generic.observe import Page, Word

SCOPE = 'document'
OPTIONS = {
    "type": "object",
    "additionalProperties": False,
    "required": [
        "budget",
        "settled",
        "items_axis",
        "rows_axis"
    ],
    "description": "A 事業別決算説明書 (131211): the left page of each spread prints 款・項・目 and 事務事業 rows with the budget and settled amounts. Department rows, code copies, explanation items and 不用額 are arranged before the columns are read (ingestion/generic/patterns/quirks/explained_projects.py).",
    "properties": {
        "budget": {
            "type": "string",
            "minLength": 1,
            "description": "The heading of the budget column (予算現額)."
        },
        "settled": {
            "type": "string",
            "minLength": 1,
            "description": "A word of the heading of the settled column (決算)."
        },
        "items_axis": {
            "type": "string",
            "minLength": 1,
            "description": "The axis of the explanation's items (ア・イ・(ア)), compared with the row's settled amount alone."
        },
        "rows_axis": {
            "type": "string",
            "minLength": 1,
            "description": "The axis of the 事務事業 rows (the breakdown of the 目): the axis of the rows a volume continues (`continued_rows`)."
        },
        "title": {
            "type": "string",
            "minLength": 1,
            "description": "A title printed over the name and budget columns (予算説明): it heads no amount column."
        },
        "items": {
            "enum": [
                "axis",
                "excluded"
            ],
            "description": "What the explanation's items become: nodes on `items_axis` (axis, the default), or nothing (excluded: a 歳入節別決算説明書's items explain the 節, they are no breakdown of it; their codes and amounts are taken out like the facing page)."
        },
        "remainder": {
            "enum": [
                "unused",
                "surplus"
            ],
            "description": "What the bare amount under a row is: its 不用額, the 予算現額 less the 決算額 (unused, the default, a note), or, in a 歳入節別決算説明書, the 決算額 less the 予算現額 (surplus, the 予算現額に比し増減 the facing page explains: taken out, part of no sum)."
        },
        "spaced_header_codes": {
            "const": True,
            "description": "The running header sets a code's digits apart (`１ ５ 国庫支出金`, 131211 R6 歳入節別決算説明書 2冊目): OCR reads each digit as a word of its own, and the digits before the name are one code (`continued_rows`). Without it a bare number with no name is dropped and the code is its last digit."
        }
    }
}

KANA = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン'
CODE = re.compile(rf'^(?:[0-9]+|[(（][0-9]+[)）]|[{KANA}]|[(（][{KANA}][)）]|[a-zA-Z]|[(（][a-zA-Z][)）])$')
ITEM_LEVELS = (re.compile(rf'^[{KANA}]$'), re.compile(rf'^\([{KANA}]\)$'), re.compile(r'^[a-z]$'), re.compile(r'^\([a-z]\)$'))
ITEM = re.compile(rf'^(?:[{KANA}]|[(（][{KANA}][)）]|[a-zA-Z]|[(（][a-zA-Z][)）])$')
SUB_PROJECT = re.compile(r'^[(（][0-9]+[)）]')
DEPARTMENT = re.compile(r'^[(（][^()（）]+[)）]$')
DEPARTMENT_TAIL = re.compile(r'^(.+?)[(（]([^()（）]+)[)）]$')
CARRIED = re.compile(r'^[(（](令和[0-9]+年度(?:繰越明許費|事故繰越し)分)\s*(△?[0-9]{1,3}(?:,[0-9]{3})*)\s*円[)）]$')
AMOUNT = re.compile(r'^△?[0-9]{1,3}(?:,[0-9]{3})*円?$')
STEP = 12.0
SAME_LINE = 4.0
CONTINUED = -1


@dataclass
class Moved:
    page: int
    word: Word
    kind: str
    owner: tuple[int, float] | None = None
    value: int | None = None


@dataclass
class Item:
    page: int
    code: str
    name: str | None
    box: tuple[float, float, float, float]
    amount: str
    amount_box: tuple[float, float, float, float]
    owner: tuple[int, float]


def _box(words: list[Word]) -> tuple[float, float, float, float]:
    return min(w.x0 for w in words), min(w.y0 for w in words), max(w.x1 for w in words), max(w.y1 for w in words)


KANA_SHAPES = str.maketrans({'工': 'エ', '才': 'オ', '力': 'カ', '夕': 'タ', '卜': 'ト', '二': 'ニ', '八': 'ハ',
                             '口': 'ロ', '已': 'コ', '千': 'チ', '牛': 'キ', '七': 'セ'})
KEY_VARIANTS = str.maketrans({'污': '汚'})
KANA_SHAPES_FROM = ('工', '才', '力', '夕', '卜', '二', '八', '口', '已', '千', '牛')


def _code(text: str) -> str:
    text = normalize(text).replace('（', '(').replace('）', ')')
    if len(text.strip('()')) != 1:
        return text
    return text.translate(KANA_SHAPES).lower()


def _unstacked(words: list[Word], middle: float, right: float) -> list[Word]:
    column = [w for w in words if middle <= (w.x0 + w.x1) / 2 < right]
    result = []
    for w in words:
        text = normalize(w.text).rstrip('、。一ー').translate(KANA_SHAPES)
        if not (len(text) > 1 and w in column and w.x1 < middle + (right - middle) * .3 and all(c in KANA for c in text)
                and all(KANA.index(b) - KANA.index(a) == 1 for a, b in zip(text, text[1:]))):
            result.append(w)
            continue
        bottom = w.y0 + (w.y1 - w.y0) * len(text) / len(normalize(w.text))
        beside = next((found for slack in (0.0, SAME_LINE) if len(found := sorted(
            (a for a in column if a.x0 > w.x1 and _value(a.text) is not None and w.y0 - slack <= (a.y0 + a.y1) / 2 <= bottom + slack),
            key=lambda a: a.y0)) == len(text)), None)
        if beside is None:
            result.append(w)
            continue
        result += [Word(c, w.x0, a.y0, w.x1, a.y1) for c, a in zip(text, beside)]
    return result


def _value(text: str) -> int | None:
    text = normalize(text).replace('円', '')
    if not AMOUNT.match(text + '円'):
        return None
    return -int(text[1:].replace(',', '')) if text.startswith('△') else int(text.replace(',', ''))


def _lines(words: list[Word]) -> list[list[Word]]:
    lines: list[list[Word]] = []
    for word in sorted(words, key=lambda w: ((w.y0 + w.y1) / 2, w.x0)):
        middle = (word.y0 + word.y1) / 2
        if lines and abs((lines[-1][0].y0 + lines[-1][0].y1) / 2 - middle) <= SAME_LINE:
            lines[-1].append(word)
        else:
            lines.append([word])
    return [sorted(line, key=lambda w: w.x0) for line in lines]


def _heading(page: Page, text: str, after: float = 0.0) -> tuple[float, float, float] | None:
    for line in _lines(page.words):
        chars = [(c, w) for w in line if w.x0 >= after for c in normalize(w.text).replace(' ', '')]
        joined = ''.join(c for c, _ in chars)
        start = joined.find(text)
        if start >= 0:
            span = [w for _, w in chars[start:start + len(text)]]
            return span[0].x0, span[-1].x1, max(w.y1 for w in span)
    return None


def _edges(page: Page, setting: dict) -> tuple[float, float, float, float, float] | None:
    budget = _heading(page, setting['budget'])
    settled = _heading(page, setting['settled'], budget[1]) if budget else None
    if budget is None or settled is None:
        return None
    verticals = sorted({round(r.x0, 1) for r in page.rules if r.x0 == r.x1 and r.y0 < budget[2] < r.y1 + 40})
    left = max((x for x in verticals if x < budget[0]), default=None)
    middle = max((x for x in verticals if budget[1] < x < settled[0]), default=None)
    right = min((x for x in verticals if x > settled[1]), default=None)
    if left is None or middle is None or right is None:
        return None
    inner = max((r.x0 for r in page.rules if r.x0 == r.x1 and r.x0 < left - 20 and r.y1 - r.y0 > 40), default=0.0)
    return inner, left, middle, right, max(budget[2], settled[2])


HEAD_X = 100.0
CODE_X = 118.0
ITEM_LINE = re.compile(rf'^([(（][{KANA}][)）]|[{KANA}]|[(（][a-zA-Z][)）](?=\s*[^\x00-\x7f]|$)|[a-zA-Z](?=\s*[^\x00-\x7f]|$))\s*(.*)$')
NAME_GAP = 15.0


def _section(text: str, department: str | None) -> tuple[str, str, str | None] | None:
    found = LEADING_CODE.match(text)
    if not found:
        return None
    code = found.group(1).replace('（', '(').replace('）', ')')
    name = _key(text[found.end():])
    if not name or not re.match(r'[^0-9,円%]', name):
        return None
    return code, name[:8], _key(department).replace('（', '(').replace('）', ')') if department else None


def explained_items(page: Page) -> list[dict]:
    items, section, headed, uncoded = [], None, False, []
    lines = _lines(page.words)
    for index, line in enumerate(lines):
        if len(line) > 1 and re.fullmatch(r'[(（][a-zA-Z]', line[0].text) and line[1].text[:1] in ')）':
            line = [replace(line[0], text=line[0].text + line[1].text[0], x1=line[1].x0 + 4),
                    replace(line[1], text=line[1].text[1:])] + line[2:]
        first = normalize(line[0].text)
        bare = first.strip('()（）')
        if bare and bare[0] in '工才力夕卜二八口' and (len(bare) == 1 or first.startswith(('(', '（')) or bare[1:2] in ' 　'):
            first = first.replace(bare[0], bare[0].translate(KANA_SHAPES), 1)
        found = ITEM_LINE.match(first)
        if found and line[0].x0 >= CODE_X and not found.group(1).isascii():
            found = None
        if not found:
            text = normalize(''.join(w.text for w in line))
            if headed and CODE_X <= line[0].x0 < CODE_X + 9 and re.match(r'[^0-9①-⑳主]', text):
                uncoded.append((len(items), section, _item_name(line)))
            if not headed:
                headed = '執行率' in text
            elif '%' not in text and line[0].x0 < HEAD_X and (key := _section(text, None)):
                second = normalize(''.join(w.text for w in lines[index + 1])) if index + 1 < len(lines) else ''
                department = DEPARTMENT.match(second) and not CARRIED.match(second)
                section = key[:2] + ((_section(text, second) or key)[2] if department else None,)
            continue
        name, end = found.group(2), line[0].x1
        for word in line[1:]:
            if word.x0 - end > NAME_GAP:
                break
            name, end = name + normalize(word.text), word.x1
        if name:
            items.append({'section': section, 'code': normalize(found.group(1)).replace('（', '(').replace('）', ')').lower(),
                          'name': name, 'used': False})
    return _uncoded(items, uncoded)


def _item_name(line: list[Word]) -> str:
    name, end = normalize(line[0].text), line[0].x1
    for word in line[1:]:
        if word.x0 - end > NAME_GAP:
            break
        name, end = name + normalize(word.text), word.x1
    return name


def _uncoded(items: list[dict], uncoded: list[tuple[int, object, str]]) -> list[dict]:
    for index, section, name in reversed(uncoded):
        if not 0 < index < len(items):
            continue
        before, after = items[index - 1], items[index]
        if before['section'] != section or after['section'] != section:
            continue
        if sum(1 for i, _, _ in uncoded if i == index) != 1:
            continue
        a, b = before['code'], after['code']
        if a in KANA and b in KANA and KANA.index(b) - KANA.index(a) == 2:
            items.insert(index, {'section': section, 'code': KANA[KANA.index(a) + 1], 'name': name, 'used': False})
    return items


def _same(right, left) -> bool:
    if right is None or left is None or right[0] != left[0] or right[2] != left[2]:
        return False
    a, b = right[1], left[1]
    if a == b or (len(a) == len(b) and sum(x != y for x, y in zip(a, b)) <= 1):
        return True
    return any((x[:i] + x[i + 1:]) == y[:len(x) - 1] for x, y in ((a, b), (b, a)) for i in range(len(x)))


def _name(lists: list[list[dict]], section, code: str, later: list[list[dict]] | None = None) -> str | None:
    pending = False
    for entries in lists:
        open_ = [e for e in entries if not e['used'] and _same(e['section'], section)]
        if section is not None and open_:
            found = next((i for i, e in enumerate(open_) if e['code'] == code), None)
            if found is None:
                pending = True
                continue
            for e in open_[:found + 1]:
                e['used'] = True
            return open_[found]['name']
    if pending:
        return None
    open_ = [e for entries in (lists if later is None else later) for e in entries if not e['used'] and e['section'] is None]
    found = next((i for i, e in enumerate(open_[:3]) if e['code'] == code), None)
    if found is None:
        return None
    for e in open_[:found + 1]:
        e['used'] = True
    return open_[found]['name']


LEADING_CODE = re.compile(r'^([0-9]+|[(（][0-9]+[)）])\s*')
NAME_OFFSET = 10.0


def _key(text: str) -> str:
    text = re.sub(r'(?<=[ァ-ヶ])[一－-]', 'ー', text.replace(' ', '')).translate(KEY_VARIANTS)
    shapes = ''.join(KANA_SHAPES_FROM)
    while (found := re.sub(rf'[{shapes}](?=[ァ-ヶー])|(?<=[ァ-ヶー])[{shapes}]',
                           lambda m: m.group(0).translate(KANA_SHAPES), text)) != text:
        text = found
    return text


def _relabel(label: list[Word], text: str, name_x: float) -> tuple[list[Word], float]:
    found = LEADING_CODE.match(text)
    top, bottom = min(w.y0 for w in label), max(w.y1 for w in label)
    name = text[found.end():] if found else text
    words = []
    if found:
        code = found.group(1)
        words.append(Word(code, name_x - 3 - 5 * len(code), top, name_x - 3, bottom))
    words.append(Word(name, name_x, top, name_x + max(label[-1].x1 - label[0].x0, 9 * len(name)), bottom))
    return words, name_x - (label[0].x0 + NAME_OFFSET)


def arrange(pages: list[Page], setting: dict, continued: list[dict] | None = None
            ) -> tuple[list[Page], list[Moved], list[Item], dict[tuple[int, int], int]]:
    result, moved, items, levels = [], [], [], {}
    lefts = {page.number for page in pages if _edges(page, setting) is not None}
    by_number = {page.number: page for page in pages}
    names = {number: explained_items(by_number[number + 1]) for number in lefts
             if number + 1 in by_number and number + 1 not in lefts}
    totals: dict[str, float | None] = {}
    last_named: tuple[float, int, float] | None = None
    last_budget: tuple[int, float, int, int | None] | None = None
    department_x: float | None = None
    last_section = None
    base = 0.0
    for row in continued or ():
        text = row['code'] + row['name']
        if 'department' in row:
            department_x = 0.0
            last_section = _section(text, f'({row["department"]})')
        elif SUB_PROJECT.match(row['code']):
            last_section = _section(text, None)
        else:
            totals[_key(text)] = None
            department_x, last_section = None, _section(text, None)
        last_named = (CONTINUED, 0.0, 0.0)
    for page in pages:
        edges = _edges(page, setting)
        if edges is None:
            if page.number - 1 in names:
                moved += [Moved(page.number, w, 'explanation') for w in page.words]
                result.append(replace(page, words=[]))
            else:
                result.append(page)
            continue
        inner, left, middle, right, header_bottom = edges
        if setting.get('remainder') == 'surplus':
            heads = [w for w in page.words if (w.y0 + w.y1) / 2 <= header_bottom]
        else:
            heads = [w for w in page.words if w.y0 <= header_bottom + 2]
        body = _unstacked([w for w in page.words if w not in heads], middle, right)
        keep = heads
        title = _heading(page, setting['title']) if setting.get('title') else None
        if title is not None:
            keep = [w for w in keep if not (abs(w.y1 - title[2]) < 3 and title[0] - 1 <= w.x0 and w.x1 <= title[1] + 1)]
        lines = _lines(body)
        delta = 0.0
        for index, line in enumerate(lines):
            label = [w for w in line if (w.x0 + w.x1) / 2 < left]
            budget = [w for w in line if left <= (w.x0 + w.x1) / 2 < middle]
            column = [w for w in line if middle <= (w.x0 + w.x1) / 2 < right]
            codes = [w for w in column if CODE.match(_code(w.text)) and w.x1 < middle + (right - middle) * .3]
            amounts = [w for w in column if w not in codes]
            outside = [w for w in line if w not in label and w not in budget and w not in column]
            settled_value = _value(''.join(w.text for w in amounts)) if amounts else None
            if label:
                text = normalize(''.join(w.text for w in label))
                x = label[0].x0
                if codes:
                    moved += [Moved(page.number, w, 'code copy') for w in codes]
                if not budget and not amounts and not codes:
                    if CARRIED.match(text) and last_named is not None and last_named[0] != CONTINUED:
                        moved += [Moved(page.number, w, 'carried', (last_named[1], last_named[2])) for w in label]
                        keep += outside
                        continue
                    keep += [replace(w, x0=w.x0 + delta, x1=w.x1 + delta) for w in label] + outside
                    continue
                if x < inner - 6:
                    department_x = None
                    if any(w.x0 >= inner - 1 for w in label):
                        label = [Word(text, label[0].x0, min(w.y0 for w in label), label[-1].x1, max(w.y1 for w in label))]
                    keep += label + budget + amounts + outside
                    delta = 0.0
                    continue
                full, department = text, None
                for following in lines[index + 1:]:
                    if any(left <= (w.x0 + w.x1) / 2 for w in following):
                        break
                    second = normalize(''.join(w.text for w in following if (w.x0 + w.x1) / 2 < left))
                    if CARRIED.match(second):
                        continue
                    if DEPARTMENT.match(second):
                        department = second
                        break
                    if not second or LEADING_CODE.match(second):
                        break
                    full += second
                if department is not None and _key(full) in totals and (totals[_key(full)] is None or abs(totals[_key(full)] - x) <= 8):
                    level = 1
                elif department_x is not None and SUB_PROJECT.match(text):
                    level = 2
                else:
                    level, department_x = 0, None
                    totals[_key(full)] = x
                if level == 1:
                    department_x = x
                base = inner + 4
                label, delta = _relabel(label, text, base + NAME_OFFSET + level * STEP)
                last_named = (base + level * STEP, page.number, min(w.y0 for w in label))
                levels[page.number, round(last_named[2])] = level
                last_section = _section(full, department if level == 1 else None)
                keep += label + budget + amounts + outside
                if budget and settled_value is not None:
                    last_budget = (page.number, min(w.y0 for w in label), _value(''.join(w.text for w in budget)) or 0, settled_value)
                continue
            item_code = _code(codes[0].text) if codes else ''
            item_code = {'1': 'イ', '(1)': '(イ)'}.get(item_code, item_code)
            if codes and amounts and last_named is not None and setting.get('items') == 'excluded':
                moved += [Moved(page.number, w, 'explanation') for w in codes + amounts]
                keep += budget + outside
                continue
            if codes and amounts and last_named is not None and ITEM.match(item_code):
                code = item_code
                if code != _code(codes[0].text):
                    moved.append(Moved(page.number, codes[0], 'misread code'))
                own = page.number if last_named[0] == CONTINUED else last_named[1]
                lists = [names[own]] if own in names else []
                owner = (CONTINUED, 0.0) if last_named[0] == CONTINUED else (last_named[1], last_named[2])
                then = page.number if last_named[0] == CONTINUED else last_named[1] + 2
                later = [names[then]] if then in names else []
                name = _name(lists, last_section, code, later)
                items.append(Item(page.number, code, name, _box(codes), normalize(''.join(w.text for w in amounts)).replace('円', ''),
                                  _box(amounts), owner))
                keep += budget + outside
                continue
            if setting.get('remainder') == 'surplus' and amounts and not codes and not budget and settled_value is None:
                text = normalize(''.join(w.text for w in amounts))
                settled_value = _value('△' + text[1:]) if text[:1] in '-－' else None
            if amounts and not codes and not budget and last_budget is not None and settled_value is not None:
                number, y, planned, spent = last_budget
                if setting.get('remainder') == 'surplus':
                    if spent is not None and spent - planned == settled_value:
                        moved += [Moved(page.number, w, 'explanation') for w in amounts]
                        keep += outside
                        last_budget = None
                        continue
                elif spent is not None and planned - spent == settled_value:
                    moved += [Moved(page.number, w, 'unused', (number, y), settled_value) for w in amounts]
                    keep += outside
                    last_budget = None
                    continue
                after = lines[index + 1] if index + 1 < len(lines) else []
                rest = _value(''.join(w.text for w in after if middle <= (w.x0 + w.x1) / 2 < right)) \
                    if after and all(middle <= (w.x0 + w.x1) / 2 < right for w in after) else None
                if spent is not None and rest is not None and planned - spent == settled_value + rest:
                    moved += [Moved(page.number, w, 'forward', (number, y), settled_value) for w in amounts]
                    keep += outside
                    last_budget = (number, y, planned, spent + settled_value)
                    continue
                if (spent is not None and page.number == max(lefts) and 0 < settled_value < planned - spent
                        and not any(middle <= (w.x0 + w.x1) / 2 < right for later in lines[index + 1:] for w in later)):
                    moved += [Moved(page.number, w, 'forward', (number, y), settled_value) for w in amounts]
                    keep += outside
                    continue
            if amounts and not codes and not budget and last_budget is None and settled_value is not None \
                    and last_named is not None and last_named[0] == CONTINUED:
                moved += [Moved(page.number, w, 'unused', (CONTINUED, 0.0), settled_value) for w in amounts]
                keep += outside
                continue
            keep += line
        result.append(replace(page, words=[part for w in keep for part in _split_unit(w)]))
    return result, moved, items, levels


FUSED = re.compile(r'^(△?[0-9]{1,3}(?:,[0-9]{3})*)円$')


def _split_unit(word: Word) -> list[Word]:
    found = FUSED.match(normalize(word.text))
    if not found:
        return [word]
    figure = found.group(1)
    cut = word.x0 + (word.x1 - word.x0) * len(figure) / (len(figure) + 2)
    return [replace(word, text=figure, x1=cut), replace(word, text='円', x0=cut)]


def attach(built, items: list[Item], setting: dict, unit: str = '円', declared: list[dict] | None = None) -> list[str]:
    from ingestion.generic.patterns.quirks.inner_tables import node_key
    axis = setting['items_axis']
    rows = [n for n in built.nodes if not n.get('level_header')]
    problems, last, used = [], {}, set()
    for item in items:
        if item.owner[0] == CONTINUED:
            owner = next((n for n in reversed(built.nodes) if n.get('continued')), None)
        else:
            owner = next((n for n in rows if n['physical_page'] == item.owner[0] and abs(n['y0'] - item.owner[1]) < 3), None)
        if owner is None:
            problems.append(f'説明の項目の行が無い: {item.page}頁 {item.code} {item.amount}')
            continue
        if item.name is None:
            found = next((i for i, d in enumerate(declared or ()) if i not in used and d['page'] == item.page
                          and d['code'] == item.code and d['amount'] == item.amount), None)
            if found is None:
                problems.append(f'説明の項目の名前が対向頁に無い: {item.page}頁 {item.code} {item.amount}')
            else:
                used.add(found)
                item = replace(item, name=declared[found]['name'])
        level = next(i for i, pattern in enumerate(ITEM_LEVELS) if pattern.match(item.code))
        parent = next((last[owner['node_key'], above] for above in range(level - 1, -1, -1)
                       if (owner['node_key'], above) in last), None) if level else owner
        if parent is None:
            problems.append(f'説明の項目の上の段の項目が無い: {item.page}頁 {item.code}')
            continue
        key = node_key(item.page, item.box, axis)
        node = {'node_key': key, 'parent_node_key': parent['node_key'], 'axis_header': axis,
                'depth': (parent['depth'] + 1) if parent['axis_header'] == axis else 1, 'level_header': None,
                'code_text': item.code, 'name_text': item.name or '', 'physical_page': item.page,
                'x0': item.box[0], 'y0': item.box[1], 'x1': item.box[2], 'y1': item.box[3]}
        built.nodes.append(node)
        built.amounts.append({'node_key': key, 'header_path': setting.get('settled_heading', '決算額'),
                              'amount_text': item.amount, 'unit_text': unit, 'physical_page': item.page,
                              'x0': item.amount_box[0], 'y0': item.amount_box[1], 'x1': item.amount_box[2], 'y1': item.amount_box[3]})
        last[owner['node_key'], level] = node
        for deeper in range(level + 1, len(ITEM_LEVELS)):
            last.pop((owner['node_key'], deeper), None)
    problems += [f'宣言した説明の項目の名前に当たる項目が無い: {d["page"]}頁 {d["code"]} {d["amount"]}'
                 for i, d in enumerate(declared or ()) if i not in used]
    return problems


def _running_header(page: Page, spaced: bool = False) -> list[tuple[str, str, tuple[float, float, float, float]]]:
    lines = _lines(page.words)
    heads = next((i for i, line in enumerate(lines) if normalize(line[0].text).startswith('款項目')), None)
    for words in reversed(lines[:heads or 0]):
        found = []
        for word in words:
            text = normalize(word.text)
            if spaced and re.fullmatch(r'[0-9]+', text) and found and not found[-1][1]:
                found[-1][0] += text
                found[-1][2].append(word)
            elif re.fullmatch(r'[0-9]+', text):
                found.append([text, '', [word]])
            elif found:
                found[-1][1] += text
                found[-1][2].append(word)
        if found and normalize(words[0].text).isdigit():
            return [(code, name, _box(boxed)) for code, name, boxed in found if name]
    return []


def _level(row: dict) -> int:
    return 1 if 'department' in row else 2 if SUB_PROJECT.match(row['code']) else 0


def continue_rows(built, pages: list[Page], continued: list[dict], levels: dict[tuple[int, int], int],
                  subject_axis: str, axis: str, setting: dict, split: bool = True) -> list[str]:
    spaced = bool(setting.get('spaced_header_codes'))
    first = min((p for p in pages if _running_header(p, spaced)), key=lambda p: p.number, default=None)
    if first is None:
        return ['続きの冊の頁に款・項・目の見出しが無い']
    header = _running_header(first, spaced)
    if len(header) != 3:
        return [f'続きの冊の見出しが款・項・目の3つでない: {[c + n for c, n, _ in header]}']
    from ingestion.generic.patterns.quirks.inner_tables import node_key
    chain, parent = [], None
    for index, (code, name, box) in enumerate(header):
        node = {'node_key': node_key(first.number, box, subject_axis), 'parent_node_key': parent, 'axis_header': subject_axis,
                'depth': index + 1, 'level_header': '款項目'[index], 'code_text': code, 'name_text': name,
                'physical_page': first.number, 'x0': box[0], 'y0': box[1], 'x1': box[2], 'y1': box[3]}
        chain.append(node)
        parent = node['node_key']
    box = header[-1][2]
    rows = []
    for index, row in enumerate(continued):
        name = row['name'] + (f'({row["department"]})' if 'department' in row and not split else '')
        key = 'n-' + node_key(first.number, (box[0] + index + 1, box[1], box[2], box[3]), axis)[2:]
        rows.append({'node_key': key, 'parent_node_key': (rows[-1] if rows else chain[-1])['node_key'], 'axis_header': axis,
                     'depth': index + 1, 'level_header': None, 'code_text': row['code'].strip('()（）'), 'name_text': name,
                     'physical_page': first.number, 'x0': box[0], 'y0': box[1], 'x1': box[2], 'y1': box[3],
                     'department_text': row.get('department') if split else None, 'continued': True})
    by_level = {'款': None, '項': chain[0], '目': chain[1]}
    for node in built.nodes:
        if node['parent_node_key'] is not None:
            continue
        if node['axis_header'] == subject_axis:
            if node['level_header'] != '款':
                if node['level_header'] not in by_level:
                    return [f'続きの冊の頭の科目の段が分からない: {node["code_text"]} {node["name_text"]!r}']
                node['parent_node_key'] = by_level[node['level_header']]['node_key']
        else:
            level = next((v for (page, y), v in levels.items() if page == node['physical_page'] and abs(y - node['y0']) < 3), None)
            above = [r for r, row in zip(rows, continued) if level is not None and _level(row) < level]
            if level is None or (level > 0 and not above):
                return [f'続きの冊の頭の行の段が分からない: {node["code_text"]} {node["name_text"]!r}']
            node['parent_node_key'] = (above[-1] if level else chain[-1])['node_key']
    edges = _edges(first, setting)
    heads = next((w for w in first.words if normalize(w.text).startswith('款項目')), None)
    if edges is None or heads is None:
        return ['続きの冊の頁に款・項・目の欄が無い']
    step = (edges[0] - heads.x0) / 3
    for node in built.nodes:
        if node['axis_header'] == subject_axis and node['level_header'] in ('款', '項', '目'):
            level = min(2, max(0, round((node['x0'] - heads.x0) / step)))
            node['level_header'], node['depth'] = '款項目'[level], level + 1
    built.nodes[:0] = chain + rows
    last = {}
    for node in sorted((n for n in built.nodes if n['axis_header'] == subject_axis),
                       key=lambda n: (n not in chain, n['physical_page'], n['y0'])):
        level = '款項目'.index(node['level_header'])
        if level:
            node['parent_node_key'] = last['款項目'[level - 1]]['node_key']
        last[node['level_header']] = node
    by_key = {n['node_key']: n for n in built.nodes}

    def depth(node):
        parent = by_key.get(node['parent_node_key'])
        if parent is None or node['axis_header'] == subject_axis:
            return node['depth']
        return depth(parent) + 1 if parent['axis_header'] == node['axis_header'] else 1
    for node in built.nodes:
        node['depth'] = depth(node)
    placed = {(n['physical_page'], n['name_text']) for n in built.nodes if n['parent_node_key'] is not None}
    built.unowned[:] = [u for u in built.unowned if not (u['kind'] in ('no subject parent', 'subject depth gap')
                                                         and (u.get('page'), u.get('text')) in placed)]
    return []


def departments(built, levels: dict[tuple[int, int], int], axis: str) -> list[str]:
    problems = []
    for node in built.nodes:
        if node['axis_header'] != axis or node.get('continued') or node.get('department_text'):
            continue
        level = next((v for (page, y), v in levels.items() if page == node['physical_page'] and abs(y - node['y0']) < 3), None)
        if level != 1:
            continue
        found = DEPARTMENT_TAIL.match(node['name_text'] or '')
        if found is None:
            problems.append(f'担当部課の行の名前に部課が無い: {node["physical_page"]}頁 {node["name_text"]!r}')
            continue
        node['name_text'], node['department_text'] = found.group(1), found.group(2)
    return problems


def notes(built, moved: list[Moved], unit: str = '円') -> list[str]:
    groups: dict[tuple[str, int, tuple[int, float]], list[Moved]] = {}
    for m in moved:
        if m.kind in ('unused', 'carried', 'forward'):
            groups.setdefault((m.kind, m.page, m.owner), []).append(m)
    rows = [n for n in built.nodes if not n.get('level_header') and n['axis_header'] != '注記']
    problems = []
    for (kind, page, (number, y)), words in groups.items():
        text = normalize(''.join(m.word.text for m in words))
        if number == CONTINUED:
            owner = next((n for n in reversed(built.nodes) if n.get('continued')), None)
        else:
            owner = next((n for n in rows if n['physical_page'] == number and abs(n['y0'] - y) < 3), None)
        if owner is None:
            problems.append(f'注記の行が無い: {page}頁 {text}')
            continue
        if kind in ('unused', 'forward'):
            label, figures, amount = None, words, text.replace('円', '')
        else:
            found = CARRIED.match(text)
            label, amount = found.group(1), found.group(2)
            figures = [m for m in words if re.search(r'[0-9],[0-9]{3}|^[0-9]+円', normalize(m.word.text))] or words
        box, at = _box([m.word for m in words]), _box([m.word for m in figures])
        key = 'a-' + node_key_of(page, box)
        built.nodes.append({'node_key': key, 'parent_node_key': owner['node_key'], 'axis_header': '注記', 'depth': 1,
                            'level_header': '不用額' if kind == 'unused' else '繰越額', 'code_text': None,
                            'name_text': label, 'physical_page': page, 'x0': box[0], 'y0': box[1], 'x1': box[2], 'y1': box[3]})
        built.amounts.append({'node_key': key, 'header_path': '注記金額', 'amount_text': amount, 'unit_text': unit,
                              'physical_page': page, 'x0': at[0], 'y0': at[1], 'x1': at[2], 'y1': at[3]})
    return problems


def node_key_of(page: int, box: tuple[float, float, float, float]) -> str:
    from ingestion.generic.patterns.quirks.inner_tables import node_key
    return node_key(page, box, '注記')[2:]
