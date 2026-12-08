from __future__ import annotations

import re
import statistics
import sys
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

from ingestion.generic import page_words

GROUPS = ('name', 'account', 'kan', 'kou', 'moku', 'jigyo', 'kan_code', 'kou_code', 'moku_code', 'jigyo_code',
          'department', 'division', 'budget', 'settled', 'grade', 'direction')
UNITS = {'千円': 1000, '円': 1}

DIRECTIONS = {
    '新規': 'new',
    '廃止等に向けた検討': 'consider_end',
    '法定受託|法定扶助': 'statutory',
    '計画・規定どおり': 'as_planned',
    '一部廃止': 'reduce',
    '統合|移管': 'merge',
    '完了|終了|完成': 'complete',
    '廃止|休止': 'end',
    '縮小': 'reduce',
    '対象・規模等の見直し|^対象の見直し$': 'resize',
    '改善|見直|再編|手法': 'improve',
    '拡大|拡充|重点的に推進': 'expand',
    '現状維持|維持|継続|変更なし|推進': 'keep',
}
DIRECTION_CODES = ('new', 'expand', 'keep', 'statutory', 'as_planned', 'improve', 'resize', 'reduce', 'merge',
                   'complete', 'end', 'consider_end')


def direction_code(text: str | None, overrides: dict[str, str] | None = None) -> str | None:
    if not text:
        return None
    for pattern, code in {**(overrides or {}), **DIRECTIONS}.items():
        if re.search(pattern, text):
            if code not in DIRECTION_CODES:
                raise ValueError(f'方向性の区分が違う: {code}')
            return code
    return None


@dataclass
class Sheet:
    page: int
    name: str
    position: int = 1
    account: str | None = None
    kan: str | None = None
    kou: str | None = None
    moku: str | None = None
    jigyo: str | None = None
    kan_code: str | None = None
    kou_code: str | None = None
    moku_code: str | None = None
    jigyo_code: str | None = None
    department: str | None = None
    division: str | None = None
    budget_yen: int | None = None
    settled_yen: int | None = None
    grade_label: str | None = None
    direction: str | None = None
    indicators: list = field(default_factory=list)


def modules() -> list[Path]:
    from ingestion.lib import ocr_ink

    return [Path(__file__), Path(__file__).with_name('ocr.py'), Path(ocr_ink.__file__)]


def norm(text: str) -> str:
    text = unicodedata.normalize('NFKC', text)
    return '\n'.join(re.sub(r'[ \t　]+', ' ', line).strip() for line in text.splitlines())


def amount(text: str | None, unit: str) -> int | None:
    if text is None:
        return None
    text = text.replace(',', '').replace(' ', '')
    sign = -1 if text[:1] in '▲△-' and len(text) > 1 else 1
    digits = re.sub(r'^[▲△-]', '', text)
    if not re.fullmatch(r'\d+(?:\.\d+)?', digits):
        return None
    return round(sign * float(digits) * UNITS[unit])


def clean(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.replace('\n', '').strip()
    return value or None


def match(text: str, fields: list) -> tuple[dict[str, str], dict[str, str]]:
    found: dict[str, str] = {}
    units: dict[str, str] = {}
    for field_ in fields:
        pattern = field_ if isinstance(field_, str) else field_['pattern']
        hit = re.search(pattern, text, re.M)
        if not hit:
            continue
        values = hit.groupdict()
        for key, value in values.items():
            if key.endswith('_more'):
                continue
            if key not in GROUPS:
                raise ValueError(f'組の名前が違う: {key}')
            if key not in found and clean(value) is not None:
                found[key] = clean(value) + (clean(values.get(f'{key}_more')) or '')
                if key in ('budget', 'settled') and not isinstance(field_, str) and 'unit' in field_:
                    units[key] = field_['unit']
    return found, units


def build(found: dict[str, str], number: int, workflow: dict, position: int = 1, units: dict[str, str] | None = None) -> Sheet | None:
    unit = workflow.get('unit', '千円')
    units = {**(unit if isinstance(unit, dict) else {'budget': unit, 'settled': unit}), **(units or {})}
    found = dict(found)
    if 'name' not in found:
        print(f'p{number}: 事業名が読めないので読まない', file=sys.stderr)
        return None
    grade = found.pop('grade', None)
    budget, settled = found.pop('budget', None), found.pop('settled', None)
    return Sheet(page=number, position=position, **found, budget_yen=amount(budget, units['budget']), settled_yen=amount(settled, units['settled']),
                 grade_label=grade)


def parse(text: str, number: int, workflow: dict, position: int = 1) -> Sheet | None:
    found, units = match(text, workflow['fields'])
    return build(found, number, workflow, position, units)


SPACED = re.compile(r'(?<!\S)(?:[^\x00-\x7f\s] ){2,}[^\x00-\x7f\s](?!\S)')


def unspace(text: str) -> str:
    return SPACED.sub(lambda m: m.group(0).replace(' ', ''), text)


def word_pages(path, ocr: list | None = None, marks: dict | None = None) -> list:
    out = ocr if ocr is not None else page_words.pages(Path(path))
    return [mark(path, page, marks) for page in out] if marks else out


def mark(path, page, marks: dict):
    targets = [word for word in page.words if re.search(marks['pattern'], unicodedata.normalize('NFKC', word.text))]
    if not targets:
        return page
    import numpy
    import pypdfium2

    scale = 4
    document = pypdfium2.PdfDocument(str(path))
    try:
        image = numpy.asarray(document[page.number - 1].render(scale=scale).to_pil().convert('L')) < 128
    finally:
        document.close()
    lo, hi = marks['x']

    def inked(word) -> bool:
        left = statistics.median(other.x0 for other in targets if abs(other.x0 - word.x0) <= 15)
        box = image[int((word.y0 + 1) * scale):int((word.y1 - 1) * scale), int((left + lo) * scale):int((left + hi) * scale)]
        return box.size > 0 and box.mean() >= marks.get('ink', 0.05)

    words = [page_words.Word(f'✔{word.text}', word.x0, word.y0, word.x1, word.y1) if word in targets and inked(word) else word
             for word in page.words]
    return page_words.Page(page.number, page.width, page.height, words)


def pages(path, ocr: list | None = None, marks: dict | None = None) -> list[tuple[int, str]]:
    return [(page.number, unspace(norm('\n'.join(page_words.lines(page))))) for page in word_pages(path, ocr, marks)]


def read_csv(path, workflow: dict) -> list[Sheet]:
    import csv
    columns = workflow['columns']
    if unknown := set(columns) - (set(GROUPS) - {'budget', 'settled'}):
        raise ValueError(f'組の名前が違う（CSV は金額を読まない）: {sorted(unknown)}')
    with open(path, encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    specs = {key: [{'column': c} if isinstance(c, str) else c for c in (spec if isinstance(spec, list) else [spec])]
             for key, spec in columns.items()}
    if rows and (missing := {c['column'] for cs in specs.values() for c in cs} - set(rows[0])):
        raise ValueError(f'CSV に列が無い: {sorted(missing)}')

    def cell(row, spec):
        value = clean(unicodedata.normalize('NFKC', row[spec['column']] or '')) or ''
        if 'pattern' in spec:
            value = (m.group(1) if (m := re.search(spec['pattern'], value)) else '').strip()
        return None if re.fullmatch(r'[―ー-]*', value) else value

    sheets, unnamed = [], 0
    for number, row in enumerate(rows, 1):
        found = {key: next(filter(None, (cell(row, c) for c in cs)), None) for key, cs in specs.items()}
        if not found.get('name'):
            unnamed += 1
            continue
        grade = found.pop('grade', None)
        sheets.append(Sheet(page=number, **{k: v for k, v in found.items() if v is not None}, grade_label=grade))
    if unnamed:
        print(f'{Path(path).name}: 事業名の無い {unnamed} 行は読まない', file=sys.stderr)
    return sheets


def read(path, workflow: dict, ocr: list | None = None) -> list[Sheet]:
    if 'parts' in workflow:
        return [sheet for part in workflow['parts'] for sheet in read(path, part, ocr)]
    if 'columns' in workflow:
        return read_csv(path, workflow)
    if 'rows' in workflow:
        return read_rows(path, workflow, ocr)
    groups: list[tuple[int, list[str]]] = []
    texts = pages(path, ocr, workflow.get('marks'))
    if not any(text.strip() for _, text in texts):
        print(f'{Path(path).name}: 文字の層が無い（スキャン）ので読まない', file=sys.stderr)
    for number, text in texts:
        if 'skip' in workflow and re.search(workflow['skip'], text, re.M):
            continue
        if not re.search(workflow['page'], text, re.M):
            continue
        if 'start' not in workflow or re.search(workflow['start'], text, re.M):
            groups.append((number, [text]))
        elif groups:
            groups[-1][1].append(text)
    sheets = (sheet for number, texts in groups for sheet in parse_items('\n'.join(texts), number, workflow))
    return [sheet for sheet in sheets if sheet is not None]


def parse_items(text: str, number: int, workflow: dict) -> list[Sheet | None]:
    if 'item' not in workflow:
        return [parse(text, number, workflow)]
    starts = [m.start() for m in re.finditer(workflow['item'], text, re.M)]
    if not starts:
        return []
    header = text[:starts[0]]
    chunks = [text[a:b] for a, b in zip(starts, [*starts[1:], len(text)])]
    return [parse(f'{chunk}\n{header}', number, workflow, position) for position, chunk in enumerate(chunks, 1)]


def join(words: list) -> str:
    lines: list[list] = []
    for word in sorted(words, key=lambda w: (w.y0, w.x0)):
        if lines and abs(lines[-1][0].y0 - word.y0) <= (word.y1 - word.y0) * page_words.SAME_LINE:
            lines[-1].append(word)
        else:
            lines.append([word])
    out = ''
    for word in (word for line in lines for word in sorted(line, key=lambda w: w.x0)):
        text = unicodedata.normalize('NFKC', word.text)
        if out and out[-1].isascii() and text[:1].isascii():
            out += ' '
        out += text
    return out


def inside(word, anchor, spec: dict) -> bool:
    x0, x1 = spec['x']
    y0, y1 = spec.get('y', (-2, 2))
    return x0 <= (word.x0 + word.x1) / 2 <= x1 and y0 <= word.y0 - anchor.y0 <= y1


def cut(word, x: list):
    text = word.text
    width = (word.x1 - word.x0) / max(len(text), 1)
    keep = [i for i in range(len(text)) if x[0] <= word.x0 + (i + 0.5) * width <= x[1]]
    if not keep:
        return None
    if len(keep) == len(text):
        return word
    return page_words.Word(text[keep[0]:keep[-1] + 1], word.x0 + keep[0] * width, word.y0, word.x0 + (keep[-1] + 1) * width, word.y1)


def region(words: list, anchor, spec: dict) -> dict[str, str] | str | None:
    if 'from' in spec:
        refs = [word for word in words if re.search(spec['from'], unicodedata.normalize('NFKC', word.text))]
        if not refs:
            return None
        above = [word for word in refs if word.y0 <= anchor.y0 + 2]
        anchor = max(above, key=lambda word: word.y0) if above else min(refs, key=lambda word: abs(word.y0 - anchor.y0))
    if 'ignore' in spec:
        words = [word for word in words if not re.search(spec['ignore'], unicodedata.normalize('NFKC', word.text))]
    pieces = [cut(word, spec['x']) for word in words] if spec.get('cut') else words
    found = [word for word in pieces if word is not None and inside(word, anchor, spec)]
    if 'before' in spec:
        floor = anchor.y0 + 2 if 'from' in spec else anchor.y0 - 2
        stops = [word.y0 for word in words if word.y0 > floor and re.search(spec['before'], unicodedata.normalize('NFKC', word.text))]
        if stops:
            found = [word for word in found if word.y0 < min(stops) - 2]
    text = clean(join(found))
    if text is None or 'pattern' not in spec:
        return text
    hit = re.search(spec['pattern'], text)
    if hit and hit.groupdict():
        return {key: value for key, value in hit.groupdict().items() if clean(value) is not None}
    return clean(hit.group(1) if hit and hit.groups() else hit.group(0) if hit else None)


def read_rows(path, workflow: dict, ocr: list | None = None) -> list[Sheet]:
    rows = workflow['rows']
    sheets: list[Sheet] = []
    carried: dict[str, str] = {}
    for page in word_pages(path, ocr, workflow.get('marks')):
        text = unspace(norm('\n'.join(page_words.lines(page))))
        carried.update(match(text, workflow.get('carry_fields', []))[0])
        if 'skip' in workflow and re.search(workflow['skip'], text, re.M):
            continue
        if not re.search(workflow['page'], text, re.M):
            continue
        header, units = match(text, workflow.get('fields', []))
        header = {**carried, **header}
        spec = rows['anchor']
        anchors = sorted((word for word in page.words if spec['x'][0] <= (word.x0 + word.x1) / 2 <= spec['x'][1]
                          and re.search(spec['pattern'], unicodedata.normalize('NFKC', word.text))), key=lambda w: (w.y0, w.x0))
        if 'below' in spec:
            heads = [word.y0 for word in page.words if re.search(spec['below'], unicodedata.normalize('NFKC', word.text))]
            anchors = [word for word in anchors if heads and word.y0 > min(heads)]
        for position, anchor in enumerate(anchors, 1):
            if any(region(page.words, anchor, field_) is not None for field_ in rows.get('skip', [])):
                continue
            found: dict[str, str] = {}
            for key, field_ in rows['fields'].items():
                value = region(page.words, anchor, field_)
                for group, text in (value.items() if isinstance(value, dict) else [(key, value)] if value is not None else []):
                    found.setdefault(group, clean(text))
            if unknown := set(found) - set(GROUPS):
                raise ValueError(f'組の名前が違う: {sorted(unknown)}')
            if sheet := build({**header, **found}, page.number, workflow, position, units):
                sheets.append(sheet)
    if rows.get('distinct'):
        seen: set[tuple] = set()
        sheets = [sheet for sheet in sheets if (key := (sheet.name, sheet.division, sheet.budget_yen, sheet.settled_yen)) not in seen
                  and not seen.add(key)]
    return sheets
