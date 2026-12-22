from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path
import re
import time
import unicodedata

AGREED_KINDS = frozenset({'総括', '数量表', '歳入の説明', '財源内訳'})
SYMBOLS = frozenset('〇○◎●◯・･…‥.．,，、。:：;；()（）[]［］【】「」『』〔〕<>＜＞-－―—‐_＿|｜/／~〜～*＊※#＃=＝"\'`')
TOP_MARGIN = .1
BOTTOM_MARGIN = .08
PAGE_NUMBER = re.compile(r'^[-‐－―(（]*[0-9]+[-‐－―)）]*(?:[-‐－―][0-9]+[-‐－―]*)?頁?$')
FRAME_WORDS = re.compile(r'単位|予算|決算|明細書|説明書|会計|附属書|ページ|頁')
HEADING_WORDS = (
    '本年度予算額', '前年度予算額', '当初予算額', '補正予算額', '予算現額', '支出済額', '収入済額', '調定額', '不用額',
    '予算額', '決算額', '比較', '増減', '財源内訳', '特定財源', '一般財源', '国庫支出金', '都支出金', '道支出金',
    '府支出金', '県支出金', '地方債', 'その他', '区分', '金額', '説明', '備考', '科目', '名称', '番号', '款', '項', '目',
    '節', '千円', '円', '本年度', '前年度', '繰越', '流用', '充用', '翌年度', '事業', '内容', '摘要', '所属', '課',
    '支出負担行為額', '未済額', '執行率', '割合', '構成比')


@dataclass(frozen=True)
class Char:
    page: int
    x: float
    y: float
    height: float
    char: str


def chars_of(page: int, word_box, text: str) -> list[Char]:
    x0, y0, x1, y1 = word_box
    raw = [c for c in str(text)]
    width = (x1 - x0) / max(len(raw), 1)
    found = []
    for index, char in enumerate(raw):
        for part in unicodedata.normalize('NFKC', char):
            if not part.isspace():
                found.append(Char(page, x0 + (index + .5) * width, (y0 + y1) / 2, y1 - y0, part))
    return found


def normalized(text) -> str:
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', str(text or '')))


def _inside(char: Char, box, tolerance: float = 1.) -> bool:
    x0, y0, x1, y1 = box
    return x0 - tolerance <= char.x <= x1 + tolerance and y0 - tolerance <= char.y <= y1 + tolerance


def _lines(chars: list[Char]) -> list[list[Char]]:
    lines: list[list[Char]] = []
    for char in sorted(chars, key=lambda c: (c.y, c.x)):
        if lines and abs(lines[-1][0].y - char.y) <= max(lines[-1][0].height, char.height, 4.) * .5:
            lines[-1].append(char)
        else:
            lines.append([char])
    return [sorted(line, key=lambda c: c.x) for line in lines]


def _reading_order(chars: list[Char]) -> list[Char]:
    return [char for line in _lines(chars) for char in line]


def _region_kind(char: Char, regions: list[dict]) -> str | None:
    for region in regions:
        if 'bbox' in region:
            if region.get('page') == char.page and _inside(char, region['bbox']):
                return region['kind']
            continue
        if not any(first <= char.page <= last for first, last in region.get('pages', ())):
            continue
        span = region.get('x_range')
        if span is None or span[0] - 1 <= char.x <= span[1] + 1:
            return region['kind']
    return None


def _residue(text: str, words) -> str:
    for word in words:
        text = text.replace(word, '')
    return ''.join(c for c in text if c not in SYMBOLS)


def conserve(chars: list[Char], nodes: list[dict], amounts: list[dict], *, page_sizes: dict[int, tuple[float, float]],
             regions: list[dict] = (), corrections: list[dict] = (), headings: list[str] = (), limit: int = 40) -> dict:
    started = time.perf_counter()
    by_page = defaultdict(list)
    for char in chars:
        by_page[char.page].append(char)
    claimed: set[Char] = set()
    invented = Counter()
    invented_examples = []
    corrected = {(rule.get('page'), normalized(rule.get('corrected_name'))): normalized(rule.get('observed_name'))
                 for rule in corrections if rule.get('corrected_name') is not None}
    for amount in amounts:
        if amount.get('physical_page') is None or amount.get('x0') is None:
            continue
        box = (amount['x0'], amount['y0'], amount['x1'], amount['y1'])
        claimed.update(c for c in by_page[amount['physical_page']] if _inside(c, box))
    placed = [n for n in nodes if n.get('physical_page') is not None and n.get('x0') is not None]
    for node in sorted(placed, key=lambda n: (n['physical_page'], n['y0'], n['x0'])):
        page = node['physical_page']
        name = normalized(node.get('name_text'))
        name = corrected.get((page, name), name)
        label = normalized(node.get('code_text')) + name
        if not label:
            continue
        box = (node['x0'], node['y0'], node['x1'], node['y1'])
        candidates = _reading_order([c for c in by_page[page] if _inside(c, box) and c not in claimed])
        printed = ''.join(c.char for c in candidates)
        matched = 0
        for block in SequenceMatcher(None, printed, label, autojunk=False).get_matching_blocks():
            claimed.update(candidates[block.a:block.a + block.size])
            matched += block.size
        if matched < len(label):
            invented[page] += len(label) - matched
            if len(invented_examples) < limit:
                invented_examples.append({'page': page, 'y': round(node['y0'], 1), 'output': label, 'printed': printed})
        department = normalized(node.get('department_text'))
        if department:
            near = [c for c in by_page[page] if c not in claimed and node['y0'] - 40 <= c.y <= node['y1'] + 40]
            found = False
            for line in _lines(near):
                text = ''.join(c.char for c in line)
                at = text.find(department)
                if at >= 0:
                    claimed.update(line[at:at + len(department)])
                    found = True
                    break
            if not found:
                invented[page] += len(department)
                if len(invented_examples) < limit:
                    invented_examples.append({'page': page, 'y': round(node['y0'], 1), 'output': department,
                                              'printed': None, 'field': 'department'})
    labels_before = defaultdict(set)
    first_row = {}
    for node in placed:
        label = normalized(node.get('code_text')) + normalized(node.get('name_text'))
        for later in by_page:
            if later > node['physical_page']:
                labels_before[later].update(x for x in (label, normalized(node.get('name_text'))) if x)
        first_row[node['physical_page']] = min(first_row.get(node['physical_page'], node['y0']), node['y0'])
    for amount in amounts:
        if amount.get('physical_page') is not None and amount.get('y0') is not None:
            first_row[amount['physical_page']] = min(first_row.get(amount['physical_page'], amount['y0']), amount['y0'])
    heading_words = sorted({normalized(part) for text in [*HEADING_WORDS, *headings] for part in re.split('[／/]', text)
                            if normalized(part)}, key=len, reverse=True)
    pages = {}
    dropped_examples = []
    rules = Counter()
    for page in sorted(by_page):
        width, height = page_sizes.get(page, (0., 0.))
        counts = {'dropped': 0, 'invented': invented[page], 'by_kind': Counter()}
        loose = [c for c in by_page[page] if c not in claimed]
        for line in _lines(loose):
            text = ''.join(c.char for c in line)
            y = line[0].y
            if height and (y < height * TOP_MARGIN or y > height * (1 - BOTTOM_MARGIN)) and (
                    PAGE_NUMBER.fullmatch(text) or FRAME_WORDS.search(text)):
                rules['頁の枠'] += len(line)
                continue
            above = page in first_row and y < first_row[page] - 1
            if above and not _residue(text, heading_words):
                rules['欄の見出し'] += len(line)
                continue
            earlier = sorted(labels_before.get(page, ()), key=len, reverse=True)
            if above and earlier and not _residue(text, earlier):
                rules['反復見出し'] += len(line)
                continue
            kept = []
            for char in line:
                kind = _region_kind(char, regions)
                if kind in AGREED_KINDS:
                    counts['by_kind'][kind] += 1
                elif char.char in SYMBOLS:
                    rules['記号'] += 1
                else:
                    kept.append((char, kind))
            if kept:
                counts['dropped'] += len(kept)
                if len(dropped_examples) < limit:
                    dropped_examples.append({'page': page, 'y': round(y, 1), 'text': ''.join(c.char for c, _ in kept),
                                             'kinds': sorted({k for _, k in kept if k})})
        pages[page] = {'dropped': counts['dropped'], 'invented': counts['invented'], 'by_kind': dict(counts['by_kind'])}
    totals = {'chars': len(chars), 'dropped': sum(p['dropped'] for p in pages.values()),
              'invented': sum(p['invented'] for p in pages.values()),
              'by_kind': dict(sum((Counter(p['by_kind']) for p in pages.values()), Counter())), 'rules': dict(rules)}
    return {'totals': totals, 'pages': pages, 'dropped_examples': dropped_examples,
            'invented_examples': invented_examples, 'elapsed': time.perf_counter() - started}


def printed_chars(source: dict, options: dict) -> tuple[list[Char], dict[int, tuple[float, float]], list[int]]:
    from ingestion.generic import mixed
    from ingestion.generic.convert import observation_cache, scope_pages
    from ingestion.generic.observe import cropped, observe
    from ingestion.generic.patterns import building, document_quirk, load as load_pattern
    from ingestion.generic.repair import Report, crop_to_box, drop_invisible
    from ingestion.generic.runtime import page_titles
    from ingestion.generic.workflow import effective_settings
    with building(options.get('workflow')):
        pages = scope_pages(source, options['account'], options.get('pages'))
        layout = effective_settings(source, options, text_pdf=True) or {}
        ocr = mixed.numbers(source, pages)
        text_pages = [p for p in pages if p not in ocr]
        text_layer = layout.get('text_layer') or {}
        character_map = text_layer.get('character_map')
        repairs = frozenset(layout.get('repairs', ()))
        pdf = Path(source['path'])
        observed = observe(pdf, text_pages, observation_cache(source, text_pages), character_map)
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
