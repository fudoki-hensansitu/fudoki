from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
import hashlib
import json
from pathlib import Path
import re

from ingestion.generic import mixed, observations, scan as scan_module
from ingestion.generic.patterns import building, document_quirk
from ingestion.generic.repair import Report
from ingestion.generic.runtime import run_pages
from ingestion.generic.tree import Built
from ingestion.generic.workflow import effective_settings
from ingestion.generic.headers import canonical
from ingestion.generic.layout import SUBJECT_LEVELS, Glyph, is_amount, lines, normalize
from ingestion.generic.notes import kind_of
from ingestion.lib.table_columns import node_columns, node_rows
from ingestion.lib.node_tables import AMOUNT_COLUMNS, coverage_regions, phase_dictionary, write_coverage_words
from ingestion.lib.parquet import write_parquet

NOTE_SEPARATOR = '／注記／'
ACCOUNT_CODE = re.compile(r'[0-9０-９][-－―—.．][0-9０-９]')
TOTAL_ROW = re.compile(r'(?:合計|総計)$|^計$')
FOOTNOTE_MARK = re.compile(r'[※＊*][0-9]+')
ITEM_NUMBER = re.compile(r'^[(（]?([0-9０-９]{1,4})(?:[)）]|[.．](?=$|[^0-9０-９]))')
CLOSING_AMOUNT = re.compile(r'[0-9][0-9,]*(?:千)?円[)）]')
PRICE = r'(?:[0-9][0-9,]*)?円'
COUNT = r'延?[0-9][0-9,]*(?:人|名|回|月|か月|日|件|台|個|世帯)?'
FORMULA = re.compile(rf'(?:{PRICE})?(?:×(?:{COUNT})?)+|{COUNT}(?:×(?:{COUNT})?)+')
LONE_PRICE = re.compile(r'[0-9][0-9,]*円')
SPACED_COUNT = re.compile(r'延[0-9][0-9,]*(?:人|名|回|月|か月|日|件|台|個|世帯)')
AMOUNT_TERM = re.compile(r'[0-9]{1,3}(?:,[0-9]{3})*')
BRACKET_CODE = re.compile(r'[【\[][0-9０-９]+[】\]]')
FUNDING_LINE = re.compile(r'[(（]特定財源.*一般財源.*[0-9][)）]')
NAME_PART_NUMBER = re.compile(r'[^0-9０-９(（][(（][0-9０-９]{1,2}[-－][0-9０-９]{1,2}[)）]')
RATIO_HEADER = re.compile(r'割合|比率|構成比|率$')
UNIT_AMOUNT = re.compile(r'[△▲]?[0-9][0-9,]*千円')
RECKONING_TAIL = re.compile(r'千円|[A-ZＡ-Ｚ]')
ZERO_MARK = re.compile(r'^0+$')


def scope_pages(source: dict, account: str, within: list | None = None) -> list[int]:
    scopes = [scope for scope in source['scope'] if scope['account'] == account]
    if len(scopes) != 1:
        raise ValueError(f'The selected original needs exactly one scope for {account}')
    pages = [page for first, last in scopes[0]['pages'] for page in range(first, last + 1)]
    if within is None:
        return pages
    chosen = [page for first, last in within for page in range(first, last + 1)]
    if not chosen or not set(chosen) <= set(pages):
        raise ValueError(f'The conversion pages {within} are not within the scope of {account}')
    return chosen


def printed(glyphs: list) -> str:
    parts, previous = [], None
    for glyph in sorted(glyphs, key=lambda g: (g.page, round(g.y0), g.x0)):
        if previous is not None and glyph.page == previous.page and abs(glyph.y0 - previous.y0) <= 2 \
                and glyph.x0 - previous.x1 > 2:
            parts.append(' ')
        parts.append(glyph.text)
        previous = glyph
    return ''.join(parts)


def union(glyphs: list) -> tuple[float, float, float, float]:
    boxes = [g.original for g in glyphs]
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def lay_notes(built) -> tuple[list[dict], list[dict], list[dict], set, list]:
    nodes, amounts, unresolved, dropped = [], [], [], set()
    codes = []
    seen = set()
    for record in built.annotations:
        label = printed(record['label'])
        count = len(record['runs'])
        if count > 1 and len(label) % count == 0 and label == label[:len(label) // count] * count:
            label = label[:len(label) // count]
        kind = kind_of(label) or record.get('hint') or kind_of(label, words=record['kind'] == 'annotation')
        if (record['kind'] == 'annotation' and (notes := document_quirk('dropped_notes')) is not None
                and record.get('hint') in notes.module.REASONS):
            dropped_notes = built.__dict__.setdefault('dropped_notes', {})
            dropped_notes.setdefault(record['hint'], []).extend([*record['label'], *(g for run in record['runs'] for g in run)])
            if record['runs'] and label[:1] and label[:1] in '(（':
                last = record['runs'][-1][-1]
                width = (last.x1 - last.x0) / max(len(last.text), 1)
                dropped_notes[record['hint']].append(Glyph(last.text + '）', last.x0, last.y0, last.x1 + width, last.y1, last.page, last.offset))
            for run in record['runs']:
                x0, y0, x1, y1 = union(run)
                built.__dict__.setdefault('dropped_note_amounts', []).append(
                    {'amount_text': ''.join(g.text for g in run), 'unit_text': record['unit'], 'physical_page': run[0].page,
                     'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1})
            continue
        if kind is None:
            if record['kind'] == 'annotation' and record['runs']:
                where = record['runs'][0][0] if record['runs'] else (record['label'][0] if record['label'] else None)
                unresolved.append({'label': label, 'amounts': [''.join(g.text for g in run) for run in record['runs']],
                                   'page': where.page if where else None, 'y': round(where.y0) if where else None})
            continue
        if record['kind'] == 'kind line':
            dropped.add((record['node_key'], record['heading']))
        joined = any(ACCOUNT_CODE.search(g.text) for g in record['label'])
        codes += [g for g in record['label'] if ACCOUNT_CODE.search(g.text) or (joined and re.fullmatch(r'[0-9０-９]{1,3}[.．]?', g.text))]
        for run in record['runs']:
            x0, y0, x1, y1 = union(run)
            page = run[0].page
            ident = (record['parent_node_key'], page, round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1), label)
            if ident in seen:
                continue
            seen.add(ident)
            key = 'a-' + hashlib.sha256(json.dumps(ident, ensure_ascii=False).encode()).hexdigest()[:24]
            lx0, ly0, lx1, ly1 = union(record['label']) if record['label'] else (x0, y0, x1, y1)
            nodes.append({'node_key': key, 'parent_node_key': record['parent_node_key'], 'axis_header': '注記',
                          'depth': 1, 'level_header': kind, 'code_text': None, 'name_text': label or None,
                          'physical_page': record['label'][0].page if record['label'] else page,
                          'x0': lx0, 'y0': ly0, 'x1': lx1, 'y1': ly1})
            amounts.append({'node_key': key, 'header_path': '注記金額', 'amount_text': ''.join(g.text for g in run),
                            'unit_text': record['unit'], 'physical_page': page, 'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1})
    return nodes, amounts, unresolved, dropped, codes


def split_notes(built) -> tuple[list[dict], list[dict], list[dict], list[dict], list]:
    nodes, amounts, unresolved, dropped, codes = lay_notes(built)
    position = lambda a: tuple(a[k] for k in ('physical_page', 'x0', 'y0', 'x1', 'y1'))
    identity = lambda a: (*position(a), normalize(a['amount_text']), a['unit_text'])
    adopted = {identity(a) for a in [*amounts, *built.__dict__.get('dropped_note_amounts', [])]}

    def resolved_note_conflict(issue):
        sources = issue.get('sources', [])
        return (issue['kind'] == 'conflicting amount' and NOTE_SEPARATOR in issue.get('header', '')
                and len(sources) == 2 and len({position(a) for a in sources}) == 2
                and all(identity(a) in adopted for a in sources))

    built.unowned[:] = [issue for issue in built.unowned if not resolved_note_conflict(issue)]
    kept = [a for a in built.amounts
            if NOTE_SEPARATOR not in a['header_path'] and (a['node_key'], a['header_path']) not in dropped]
    return kept, nodes, amounts, unresolved, codes


def amount_columns(logicals) -> list[dict]:
    return [{'header': '／'.join(band.header), 'x_range': [band.x0 - band.offset, band.x1 - band.offset], 'page': band.page,
             **({'y_ranges': [list(extent) for extent in band.extents]} if band.extents else {})}
            for logical in logicals for band in logical.bands if band.kind == 'amount' and band.x0 - band.offset < band.x1 - band.offset]


def excluded_regions(built, logicals, codes, observed) -> list[dict]:
    regions = coverage_regions([(g.page, g.original, g.text) for g in codes], kind='本文',
                               reason='注記の文言に印字された流用元・流用先の科目コード。金額は注記金額として取り込み済み。')
    if (notes := document_quirk('dropped_notes')) is not None:
        for kind, glyphs in built.__dict__.get('dropped_notes', {}).items():
            regions += coverage_regions([(g.page, g.original, g.text) for g in glyphs], kind=kind,
                                        reason=notes.module.REASONS[kind])
    for logical in logicals:
        regions += logical.excluded
        for band in logical.bands:
            excluded = {k: v for k, v in (band.excluded or {}).items() if k != 'overhang'}
            right = band.x1 - band.offset + float((band.excluded or {}).get('overhang', 0))
            if band.excluded and band.extents:
                regions += [{**excluded, 'page': band.page, 'bbox': [band.x0 - band.offset, top, right, bottom]}
                            for top, bottom in band.extents if top < bottom]
            elif band.excluded:
                regions.append({**excluded, 'pages': [[band.page, band.page]],
                                'x_range': [band.x0 - band.offset, right]})
            if band.kind == 'label' and RATIO_HEADER.search(''.join(band.header)) and band.x0 - band.offset < band.x1 - band.offset:
                regions.append({'kind': '数量表', 'reason': '比率の欄（見出しが割合・率）。金額の欄ではない。',
                                'pages': [[band.page, band.page]], 'x_range': [band.x0 - band.offset, band.x1 - band.offset]})
    regions += joined_columns(regions)
    regions += [{'kind': '本文', 'reason': '表の一部でない欄（設定で読まないと宣言した列。施策番号など）。金額ではない。',
                 'pages': [[band.page, band.page]], 'x_range': [band.x0 - band.offset, band.x1 - band.offset]}
                for logical in logicals for band in logical.bands if band.ignored]
    marks = [(page.number, (w.x0, w.y0, w.x1, w.y1), w.text) for page in observed for w in page.words
             if FOOTNOTE_MARK.fullmatch(normalize(w.text))]
    regions += coverage_regions(marks, kind='本文', reason='脚注の番号（※1）。金額ではない。')
    part_numbers = [(page.number, (w.x0, w.y0, w.x1, w.y1), w.text) for page in observed for w in page.words
                    if NAME_PART_NUMBER.search(normalize(w.text)) and normalize(w.text).endswith((')', '）'))]
    regions += coverage_regions(part_numbers, kind='本文', reason='工事名の末尾の枝番（(7-1)）。名称の一部で、金額ではない。')
    codes_printed = [(page.number, (w.x0, w.y0, w.x1, w.y1), w.text) for page in observed for w in page.words
                     if BRACKET_CODE.fullmatch(normalize(w.text))]
    regions += coverage_regions(codes_printed, kind='本文', reason='事業の識別番号（【010111】）。金額ではない。')
    closing = [(page.number, (w.x0, w.y0, w.x1, w.y1), w.text) for page in observed for w in page.words
               if CLOSING_AMOUNT.fullmatch(normalize(w.text))]
    regions += coverage_regions(formula_words(observed), kind='本文',
                                reason='単価×数量の算式（560,000円×1人×11月）の数字。計算の式で、金額ではない。')
    regions += coverage_regions(closing, kind='本文', reason='括弧書きの説明の中の金額（（令和7年5月末基金現在額 …円））。括弧を閉じるだけで開かない語で、項目の金額ではない。')
    amount_x = defaultdict(list)
    for logical in logicals:
        for band in logical.bands:
            if band.kind == 'amount':
                amount_x[band.page] += [(band.x0 - band.offset, band.x1 - band.offset, top, bottom)
                                        for top, bottom in (band.extents or [(float('-inf'), float('inf'))])]
    regions += coverage_regions(reckoning_words(observed, amount_x), kind='本文',
                                reason='説明の文中の積算の金額（保険者負担分医療費 34,905,701千円、年間費用額 40,830,874 Ａ、月 309,100円）。単位や算式の記号を添えて書いた計算の数字や月額で、項目の金額ではない。')
    regions += coverage_regions([(g.page, g.original, g.text) for g in built.repeated_codes], kind='本文',
                                reason='継続頁に繰り返し印字された科目の番号。直前の同じ科目（番号・名称が一致）の金額と番号であり、新しい金額ではない。')
    regions += coverage_regions([(g.page, g.original, g.text) for g in built.repeated_amounts], kind='親の繰り返し',
                                reason='名前のない行（予備費の節の行）。印字された金額はすべて、直上の款・項・目の同じ列の金額と一致する。親の金額の繰り返しで、新しい金額ではない。')
    regions += coverage_regions([(g.page, g.original, g.text) for g in built.unpaid_rounds], kind='本文',
                                reason='金額が印字されていない補正の回次の見出し（第２次補正）。回次の数字で、金額ではない。')
    regions += coverage_regions([(g.page, g.original, g.text) for g in built.head_counts], kind='職員',
                                reason='名前の右に印字した職員数（52人(1人)※）。人数で、金額ではない。')
    regions += coverage_regions(funding_words(observed), kind='財源内訳',
                                reason='事業の行の下に括弧で印字された財源の内訳（（特定財源 400 一般財源 40,694））。上の行の金額を財源別に分けた数字で、取り込まない。')
    regions += coverage_regions(zero_marks(logicals), kind='本文',
                                reason='名前の前に数字で描かれた箇条書きの印（00）。項目の番号は1から始まり、金額ではない。')
    for logical in built.skipped:
        by_page = defaultdict(list)
        for band in logical.bands:
            by_page[band.page].append((band.x0 - band.offset, band.top if band.top is not None else band.body_top,
                                       band.x1 - band.offset, band.body_bottom))
        for page, boxes in by_page.items():
            regions.append({'kind': '総括', 'reason': '款・項・目の欄も予算現額・支出済額の欄も持たない表（流用・繰越の一覧など）。支出の明細ではない。',
                            'page': page, 'bbox': [min(b[0] for b in boxes), min(b[1] for b in boxes),
                                                   max(b[2] for b in boxes), max(b[3] for b in boxes)]})
    totals = [note for note in built.notes if note.get('kind') == 'total amount' and note.get('box')
              and TOTAL_ROW.search(normalize(note.get('label') or ''))]
    regions += [{'kind': '総括', 'reason': '合計の行。款の和には入れない統制値。見開きでは見出しの語が反対の頁にある。',
                 'page': note['page'], 'bbox': list(note['box'])} for note in totals]
    if (uncounted := document_quirk('uncounted_subject_lines')) is not None:
        for note in built.notes:
            line = uncounted.module.declared(uncounted.value, note.get('label')) \
                if note.get('kind') == 'total amount' and note.get('box') else None
            if line is not None:
                regions.append({'kind': line['kind'], 'reason': line['reason'], 'page': note['page'], 'bbox': list(note['box'])})
    return regions


def joined_columns(regions: list[dict]) -> list[dict]:
    by_page = defaultdict(list)
    for region in regions:
        if 'x_range' in region and len(region.get('pages', [])) == 1 and region['pages'][0][0] == region['pages'][0][1]:
            by_page[(region['pages'][0][0], region['kind'], region['reason'])].append(region['x_range'])
    joined = []
    for (page, kind, reason), ranges in by_page.items():
        runs: list[list[float]] = []
        for left, right in sorted(ranges):
            if runs and left - runs[-1][1] <= .5:
                runs[-1][1] = max(runs[-1][1], right)
            else:
                runs.append([left, right])
        joined += [{'kind': kind, 'reason': reason, 'pages': [[page, page]], 'x_range': run}
                   for run in runs if sum(1 for r in ranges if run[0] <= r[0] and r[1] <= run[1]) > 1]
    return joined


def funding_words(observed) -> list[tuple]:
    found = []
    for page in observed:
        lines: list[list] = []
        for word in sorted(page.words, key=lambda w: (round(w.y0), w.x0)):
            if lines and abs(lines[-1][-1].y0 - word.y0) <= 1.5:
                lines[-1].append(word)
            else:
                lines.append([word])
        for line in lines:
            start = next((i for i, w in enumerate(line) if normalize(w.text).startswith(('(特定財源', '（特定財源'))), None)
            if start is None:
                continue
            end = next((i for i in range(start, len(line)) if normalize(line[i].text).endswith((')', '）'))), None)
            run = line[start:end + 1] if end is not None else []
            if run and FUNDING_LINE.fullmatch(normalize(''.join(w.text for w in run))):
                found += [(page.number, (w.x0, w.y0, w.x1, w.y1), w.text) for w in run]
    return found


def formula_words(observed) -> list[tuple]:
    found = []
    for page in observed:
        runs: list[list] = []
        for word in sorted(page.words, key=lambda w: (round(w.y0), w.x0)):
            if runs and abs(runs[-1][-1].y0 - word.y0) <= 1.5 and 0 <= word.x0 - runs[-1][-1].x1 <= 2.5:
                runs[-1].append(word)
            else:
                runs.append([word])
        texts = [normalize(''.join(w.text for w in run)) for run in runs]
        for index, (run, joined) in enumerate(zip(runs, texts)):
            lone = LONE_PRICE.fullmatch(joined) and any(
                abs(other[0].x0 - run[0].x0) <= 12 and 0 < other[0].y0 - run[0].y0 <= 2 * (run[0].y1 - run[0].y0)
                and following.startswith('×') for other, following in zip(runs, texts))
            after = ''.join(text for other, text in zip(runs[index + 1:index + 3], texts[index + 1:index + 3])
                            if abs(other[0].y0 - run[0].y0) <= 1.5)
            spaced = ((LONE_PRICE.fullmatch(joined) and SPACED_COUNT.match(after))
                      or (AMOUNT_TERM.fullmatch(joined) and after.startswith('×')))
            deducted = document_quirk('deducted_formulas')
            if lone or spaced or ('×' in joined and (FORMULA.fullmatch(joined) or (
                    deducted is not None and deducted.module.reckoning(joined, FORMULA, PRICE)))):
                found += [(page.number, (w.x0, w.y0, w.x1, w.y1), w.text) for w in run]
    return found


def reckoning_words(observed, amount_x: dict | None = None) -> list[tuple]:
    found = []
    for page in observed:
        runs: list[list] = []
        for word in sorted(page.words, key=lambda w: (round(w.y0), w.x0)):
            if runs and abs(runs[-1][-1].y0 - word.y0) <= 1.5 and 0 <= word.x0 - runs[-1][-1].x1 <= 2.5:
                runs[-1].append(word)
            else:
                runs.append([word])
        texts = [normalize(''.join(w.text for w in run)) for run in runs]
        for index, (run, joined) in enumerate(zip(runs, texts)):
            following = next((text for other, text in zip(runs[index + 1:index + 2], texts[index + 1:index + 2])
                              if abs(other[0].y0 - run[0].y0) <= 1.5
                              and other[0].x0 - run[-1].x1 <= 1.5 * (run[-1].y1 - run[-1].y0)), '')
            before = next((text for other, text in zip(runs[index - 1:index], texts[index - 1:index])
                           if index and abs(other[0].y0 - run[0].y0) <= 1.5), '')
            middle, height = (run[0].x0 + run[-1].x1) / 2, (run[0].y0 + run[0].y1) / 2
            if any(a <= middle <= b and top <= height <= bottom for a, b, top, bottom in (amount_x or {}).get(page.number, ())):
                continue
            if (UNIT_AMOUNT.fullmatch(joined) or (is_amount(joined) and RECKONING_TAIL.fullmatch(following))
                    or (LONE_PRICE.fullmatch(joined) and before in ('月', '月額'))):
                found += [(page.number, (w.x0, w.y0, w.x1, w.y1), w.text) for w in run]
    return found


def zero_marks(logicals) -> list[tuple]:
    found, seen = [], set()
    for logical in logicals:
        for band in logical.bands:
            for line in lines(band.words):
                first = line[0]
                if (ZERO_MARK.match(normalize(first.text)) and any(not is_amount(g.text) for g in line[1:])
                        and (first.page, first.x0, first.y0) not in seen):
                    seen.add((first.page, first.x0, first.y0))
                    found.append((first.page, first.original, first.text))
    return found


def frame_words(observed, logicals) -> list[tuple]:
    frames = defaultdict(list)
    for logical in logicals:
        for band in logical.bands:
            frames[band.page].append((band.x0 - band.offset, band.top if band.top is not None else band.body_top,
                                      band.x1 - band.offset, band.body_bottom))
    words = []
    for page in observed:
        for word in page.words:
            x, y = (word.x0 + word.x1) / 2, (word.y0 + word.y1) / 2
            if any(left <= x <= right and top <= y <= bottom for left, top, right, bottom in frames.get(page.number, ())):
                words.extend(_glued_amount_split(page.number, word))
    return words


BULLET_BEFORE_DIGIT = re.compile(r'^[〇○●◎□■◇◆・]+(?=[0-9０-９])')
GLUED_AMOUNT = re.compile(r'^(.*[^0-9,△▲])([△▲]?[0-9]{1,3}(?:,[0-9]{3})+)$')


def _glued_amount_split(page: int, word) -> list[tuple]:
    text = ITEM_NUMBER.sub(r'\1', word.text)
    text = BULLET_BEFORE_DIGIT.sub('', text)
    found = GLUED_AMOUNT.match(text)
    if not found or not re.search(r'[0-9]', found.group(1)):
        return [(page, (word.x0, word.y0, word.x1, word.y1), text)]
    width = (word.x1 - word.x0) / len(text)
    cut = word.x0 + len(found.group(1)) * width
    return [(page, (word.x0, word.y0, cut, word.y1), found.group(1)), (page, (cut, word.y0, word.x1, word.y1), found.group(2))]


@dataclass
class Table:
    nodes: list[dict]
    amounts: list[dict]
    unresolved: list[dict]
    excluded: list[dict]
    built: Built
    report: Report
    observed: list
    logicals: list
    headings: dict = field(default_factory=dict)
    plain_names: list = field(default_factory=list)
    ocr_pages: list = field(default_factory=list)


OCR_GATES = ('unread ink in amount column', 'unreadable declared amount cell', 'amount in a column of no kind',
             'unread strip seam')
OCR_REREADS = ('amount_corrections', 'code_corrections', 'amount_readings', 'code_readings', 'name_readings', 'dropped_readings', 'unit_readings',
               'header_readings')


def check_ocr_rereads(options: dict, ocr_pages: list[int]) -> None:
    declared = [key for key in OCR_REREADS if options.get(key)]
    declared += ['name_corrections'] if any('observation_id' in rule for rule in options.get('name_corrections', ())) else []
    if declared and not ocr_pages:
        raise ValueError(f'OCR rereads without OCR pages: {declared}')


def build_table(source: dict, options: dict, *, stop: bool = True) -> Table:
    with building(options.get('workflow')):
        return _build_table(source, options, stop=stop)


def _build_table(source: dict, options: dict, *, stop: bool = True) -> Table:
    if source.get('format') != 'pdf' or source.get('pdf_type') != 'text':
        raise ValueError('The generic builder reads text PDFs only')
    account = options['account']
    pages = scope_pages(source, account, options.get('pages'))
    layout = effective_settings(source, options, text_pdf=True)
    ocr_numbers = mixed.numbers(source, pages)
    check_ocr_rereads(options, ocr_numbers)
    ocr = (ocr_numbers, lambda hook: scan_module.read_pages(source, options, layout, ocr_numbers, rule_hook=hook, keep_marks=True)) if ocr_numbers else None
    built, report, observed, logicals = run_pages(
        Path(source['path']), pages, observations.words(source, [p for p in pages if p not in ocr_numbers]),
        document_kind=source['target']['document_kind'], account=account, stop=stop,
        partial=bool(options.get('partial')), direction=source.get('direction'),
        layout=(layout or {}).get('breakdown'), columns=(layout or {}).get('columns'),
        spread=(layout or {}).get('spread'), header=(layout or {}).get('header'),
        repairs=frozenset((layout or {}).get('repairs', ())), codes_right=(layout or {}).get('codes') == 'right',
        text_layer=(layout or {}).get('text_layer'), ocr=ocr, workflow=options.get('workflow'),
        row_gaps=bool(((layout or {}).get('rules') or {}).get('row_gaps')),
        rule_dark=((layout or {}).get('rules') or {}).get('dark'))
    kept, nodes, amounts, unresolved, codes = split_notes(built)
    by_node = [rule for rule in options.get('name_corrections', ()) if 'observation_id' not in rule]
    built.notes.extend({'kind': 'name correction', 'text': text} for text in correct_names(built.nodes, by_node))
    built.notes.extend({'kind': 'name correction', 'text': f'{rule["page"]}頁 {rule["observed_name"]}→{rule["corrected_name"]}'}
                       for rule in options.get('name_corrections', ()) if 'observation_id' in rule)
    built.notes.extend({'kind': 'parent correction', 'text': text}
                       for text in correct_parents(built.nodes, options.get('parent_corrections')))
    if options.get('continued_rows'):
        built.notes.append({'kind': 'continued rows', 'text': continue_volume(built.nodes, options['continued_rows'])})
    all_nodes = [*built.nodes, *nodes]
    all_amounts, headings = canonical_headings([*kept, *amounts], all_nodes, source['target']['document_kind'],
                                               (layout or {}).get('header'))
    fine_sections(all_nodes)
    plain = [name for hints in ((layout or {}).get('breakdown') or {}).values() for name in hints.get('plain_names', ())]
    declared = [{k: v for k, v in box.items() if k != 'id'} for box in options.get('excluded_boxes', ())]
    return Table(all_nodes, all_amounts, unresolved, excluded_regions(built, logicals, codes, observed) + declared,
                 built, report, observed, logicals, headings, plain, ocr_numbers)


def continue_volume(nodes: list[dict], spec: dict) -> str:
    def node_key(page: int, box: tuple[float, float, float, float], axis: str) -> str:
        return 'n-' + hashlib.sha256(f'{page}:{box[0]:.2f}:{box[1]:.2f}:{axis}'.encode()).hexdigest()[:24]
    subject = next((n['axis_header'] for n in nodes if n.get('level_header') in ('款', '項', '目')), None)
    first = min(n['physical_page'] for n in nodes)
    heads = [n for n in nodes if n['parent_node_key'] is None and n['axis_header'] != subject]
    printed: list[dict] = []
    if subject is not None and not heads:
        for index, row in enumerate(spec['subjects']):
            above = printed[-1]['node_key'] if printed else None
            found = next((n for n in nodes if n['axis_header'] == subject and n['parent_node_key'] == above
                          and n.get('level_header') == '款項目'[index] and n['code_text'] == row['code']
                          and n['physical_page'] == first), None)
            if found is None:
                break
            printed.append(found)
        if printed and len(printed) < len(spec['subjects']):
            heads = [n for n in nodes if n['parent_node_key'] == printed[-1]['node_key'] and n['axis_header'] != subject]
    at_subject = len(spec['subjects']) < 3 and not spec['rows']
    if subject is None or not (heads or at_subject):
        raise ValueError('continued_rows: the volume reads no row at the head with no parent')
    if spec['rows'] and any(n['axis_header'] != heads[0]['axis_header'] for n in heads):
        raise ValueError('continued_rows: the rows with no parent are on more than one axis')
    if not printed and heads and (len({n['physical_page'] for n in heads}) > 1 or heads[0]['physical_page'] > first + 1):
        raise ValueError('continued_rows: a row with no parent is not on the first page')
    axis = heads[0]['axis_header'] if heads else None
    top = min(n['y0'] for n in heads or [n for n in nodes if n['physical_page'] == first])
    chain, parent = [], printed[-1]['node_key'] if printed else None
    for index, row in enumerate(spec['subjects']):
        if index < len(printed):
            continue
        box = (0.0, top - 0.01 * (len(spec['subjects']) + len(spec['rows']) - index), 0.0, top)
        chain.append({'node_key': node_key(first, box, subject), 'parent_node_key': parent, 'axis_header': subject,
                      'depth': index + 1, 'level_header': '款項目'[index], 'code_text': row['code'],
                      'name_text': row.get('name'), 'physical_page': first,
                      'x0': box[0], 'y0': box[1], 'x1': box[2], 'y1': box[3]})
        parent = chain[-1]['node_key']
    depths = {n['node_key']: n['depth'] for n in nodes}
    last = {row['depth']: row['node_key'] for row in chain}
    for n in nodes:
        if n['axis_header'] != subject:
            continue
        if 1 < n['depth'] and depths.get(n['parent_node_key']) != n['depth'] - 1 and n['depth'] - 1 in last:
            n['parent_node_key'] = last[n['depth'] - 1]
        last = {d: key for d, key in last.items() if d < n['depth']} | {n['depth']: n['node_key']}
    under = parent
    rows = []
    for index, row in enumerate(spec['rows']):
        box = (0.0, top - 0.01 * (len(spec['rows']) - index), 0.0, top)
        rows.append({'node_key': node_key(first, box, axis), 'parent_node_key': parent, 'axis_header': axis,
                     'depth': index + 1, 'level_header': None, 'code_text': row['code'], 'name_text': row['name'],
                     'physical_page': first, 'x0': box[0], 'y0': box[1], 'x1': box[2], 'y1': box[3],
                     'department_text': row.get('department')})
        parent = rows[-1]['node_key']
    by_parent: dict[str, list[dict]] = {}
    for n in nodes:
        if n['parent_node_key'] is not None:
            by_parent.setdefault(n['parent_node_key'], []).append(n)

    def shift(node: dict, by: int) -> None:
        node['depth'] += by
        for child in by_parent.get(node['node_key'], ()):
            shift(child, by)
    level, taken = len(rows), [0] * len(rows)
    for n in sorted(heads, key=lambda n: (n['physical_page'], n['y0'])):
        while level and spec['rows'][level - 1].get('children') is not None \
                and taken[level - 1] >= spec['rows'][level - 1]['children']:
            level -= 1
        n['parent_node_key'] = rows[level - 1]['node_key'] if level else under
        if level:
            taken[level - 1] += 1
        shift(n, level)
    nodes[:0] = [*chain, *rows]
    if not printed:
        return '続きの冊の頭の款・項・目と事業 %d 行を金額なしで置き、親の無い %d 行をその下に付けた' % (len(rows), len(heads))
    return '続きの冊の頭に、印字の無い款・項・目 %d 行と事業 %d 行を金額なしで置き、頭の %d 行をその下に付けた' % (
        len(chain), len(rows), len(heads))


def correct_names(nodes: list[dict], rules: list[dict] | None) -> list[str]:
    notes = []
    for rule in rules or ():
        at = lambda n, name: n['physical_page'] == rule['page'] and n['name_text'] == name \
            and n['code_text'] == rule.get('code') and ('y' not in rule or abs(n['y0'] - rule['y']) <= 3)
        observed = rule['observed_name']
        printed, *replaced = [observed] if observed is None else scan_module.declared_forms(observed)
        found = [n for n in nodes if at(n, printed)]
        covered = bool(replaced) and replaced[0] == rule['corrected_name'] and 'corrected_code' not in rule
        if not found and replaced and not covered:
            found = [n for n in nodes if at(n, replaced[0])]
        done = lambda n: at(n, rule['corrected_name']) if 'corrected_code' not in rule else \
            n['physical_page'] == rule['page'] and n['name_text'] == rule['corrected_name'] \
            and n['code_text'] == rule['corrected_code'] and ('y' not in rule or abs(n['y0'] - rule['y']) <= 3)
        settled = len([n for n in nodes if done(n)])
        if not found and (settled == 1 or (covered and settled)):
            notes.append(f'{rule["observed_name"]}→{rule["corrected_name"]}（' + ('字形表' if 'corrected_code' not in rule else '読み')
                         + 'で直っていた）')
            continue
        if not found and observed is not None:
            for n in nodes:
                if n['physical_page'] != rule['page'] or n['code_text'] != rule.get('code') \
                        or ('y' in rule and abs(n['y0'] - rule['y']) > 3) \
                        or not isinstance(n['name_text'], str) or not n['name_text'].startswith(observed):
                    continue
                rest = n['name_text'][len(observed):]
                if not rest or not rule['corrected_name'].endswith(rest):
                    continue
                fixed = rule['corrected_name'][:len(rule['corrected_name']) - len(rest)]
                if len(fixed) == len(observed) and sum(a != b for a, b in zip(fixed, observed)) <= 2:
                    found = [n]
                    break
        if len(found) != 1:
            raise ValueError(f'A name correction must find one node: {rule["id"]} ({len(found)})')
        found[0]['name_text'] = rule['corrected_name']
        if 'corrected_code' in rule:
            found[0]['code_text'] = rule['corrected_code']
        code = rule['corrected_code'] if 'corrected_code' in rule else rule.get('code')
        notes.append(f'{rule.get("code") or ""}{rule["observed_name"]}→{code or ""}{rule["corrected_name"]}')
    return notes


def correct_parents(nodes: list[dict], rules: list[dict] | None) -> list[str]:
    notes = []
    for rule in rules or ():
        def one(page, code, name, what, axis=None):
            found = [n for n in nodes if n['physical_page'] == page and n['code_text'] == code and n['name_text'] == name
                     and (axis is None or n['axis_header'] == axis)]
            if len(found) != 1:
                raise ValueError(f'A parent correction must find one {what}: {rule["id"]} ({len(found)})')
            return found[0]
        child = one(rule['page'], rule['code'], rule['name'], 'item', rule.get('axis'))
        parent = one(rule['parent_page'], rule['parent_code'], rule['parent_name'], 'parent', rule.get('parent_axis'))
        child['parent_node_key'] = parent['node_key']
        if parent.get('level_header') in SUBJECT_LEVELS[:-1] and child.get('level_header') in SUBJECT_LEVELS:
            child['level_header'] = SUBJECT_LEVELS[SUBJECT_LEVELS.index(parent['level_header']) + 1]
            child['depth'] = parent['depth'] + 1
        notes.append(f'{rule["page"]}頁 {rule["code"] or ""}{rule["name"]}→{rule["parent_code"] or ""}{rule["parent_name"]}の下')
    return notes


def fine_sections(nodes: list[dict]) -> None:
    for node in nodes:
        if node['axis_header'] == '節' and node['depth'] >= 2:
            node['axis_header'] = '細節'
            node['depth'] -= 1


def canonical_headings(amounts: list[dict], nodes: list[dict], document_kind: str,
                       header: dict | None = None) -> tuple[list[dict], dict]:
    known = {label for kind, label in phase_dictionary() if kind in ('', document_kind)}
    axis = {n['node_key']: n['axis_header'] for n in nodes}
    level = {n['node_key']: n['level_header'] for n in nodes}
    changed: Counter = Counter()
    current = any(a['header_path'] == '予算現額' for a in amounts)
    for amount in amounts:
        path = canonical(amount['header_path'], axis.get(amount['node_key']), known,
                         bool((header or {}).get('kind_by_characters')), (header or {}).get('_headers_pattern'))
        if (current and '／' not in path and path not in known
                and f'予算現額／{path}' in known):
            path = f'予算現額／{path}'
        if path == '金額' and axis.get(amount['node_key']) == '科目' and level.get(amount['node_key']):
            path = f"科目／{level[amount['node_key']]}"
        if path != amount['header_path']:
            changed[(amount['header_path'], path)] += 1
            amount['header_path'] = path
    return amounts, changed


def write_files(destination: Path, table_id: str, table: Table) -> dict:
    destination = Path(destination)
    nodes_path = destination / f'{table_id}-nodes.parquet'
    amounts_path = destination / f'{table_id}-amounts.parquet'
    pick = lambda columns, rows: [{c.name: row[c.name] for c in columns} for row in rows]
    write_parquet(nodes_path, node_rows(table.nodes), columns=node_columns(table.nodes))
    write_parquet(amounts_path, pick(AMOUNT_COLUMNS, table.amounts), columns=AMOUNT_COLUMNS)
    write_coverage_words(destination / f'{table_id}.parquet', frame_words(table.observed, table.logicals),
                         amount_columns=amount_columns(table.logicals), excluded_regions=table.excluded,
                         plain_names=table.plain_names)
    return {table_id: {'nodes': nodes_path, 'amounts': amounts_path, 'notes': receipt_notes(table)}}


def receipt_notes(table: Table) -> list[str]:
    unit, pattern = table.report.unit, table.report.pattern
    sources = {key: count for key, count in (pattern.get('units') or {}).items() if count}
    named = '・'.join(f'{key} {count}頁' for key, count in sources.items())
    if unit.get('partial'):
        check = f'分冊のため款の和 {unit.get("kan_sum"):,} と印字の歳出合計は照合していない（分冊をまたぐ照合は検査の外）'
    elif unit.get('printed_total') is not None:
        check = f'款の和 {unit["kan_sum"]:,} と印字の「{unit.get("total_label")}」{unit["printed_total"]:,} が一致'
        if unit.get('rounded_match'):
            check += '（款と合計をそれぞれ四捨五入した差の範囲。quirk rounded_items）'
    else:
        check = f'款の和 {unit.get("kan_sum"):,}（頁に歳出合計の印字なし。桁だけを確かめた）'
    kinds = Counter(n['level_header'] for n in table.nodes if n['axis_header'] == '注記')
    notes = [
        '汎用のノード生成機（docs/prd/generic-node-builder）が選定の scope の頁を罫線・見出し・字下げ・番号から読んだ。'
        f'科目の段は {pattern.get("chosen")}、内訳の段は {pattern.get("detail")}。',
        f'金額の単位は {named} から決めた。{check}。',
        f'金額の注記 {sum(kinds.values())} 件（{"・".join(f"{k} {v}" for k, v in sorted(kinds.items())) or "なし"}）を注記軸に置いた。'
        + (f'種類を決められなかった注記 {len(table.unresolved)} 件は取り込んでいない。' if table.unresolved else ''),
    ]
    if table.headings:
        moved = '・'.join(f'{printed}→{kept}' for printed, kept in sorted(table.headings))
        notes.append(f'共有辞書に無い金額の見出し {len(table.headings)} 種（{sum(table.headings.values())} 件）を、印字された語から辞書の見出しに寄せた: {moved}。')
    corrected = [n['text'] for n in table.built.notes if n.get('kind') == 'name correction']
    if corrected:
        notes.append(f'原画で確かめた名称の誤読 {len(corrected)} 件を、管理 JSON の name_corrections で印字に直した: {"・".join(corrected)}。')
    removed = [n['text'] for n in table.built.notes if n.get('kind') == 'head count removal']
    if removed:
        notes.append(f'名前に付いた職員の人数 {len(removed)} 件を、管理 JSON の staff_counts で名前から外し、数量表に職員として回した: {"・".join(removed)}。')
    variants = [n['text'] for n in table.built.notes if n.get('kind') == 'variant characters']
    if variants:
        notes.append(f'Paddle が中国語の字形で読む字を、字形の対応表（ocr_variant_chars.json）で日本の字形に置き換えた: {"・".join(variants)}。')
    if table.ocr_pages:
        learned = ('段の読み方は文字層の頁から当てはめた。' if {page.number for page in table.observed} - set(table.ocr_pages)
                   else '文字層の頁が無いので、欄の種類も OCR の頁から決めた。')
        notes.append(f'文字層の無い頁 {len(table.ocr_pages)} 頁（{"・".join(map(str, table.ocr_pages))}）は、固定した OCR の観測（頁の単語）と描画の罫線で読み、'
                     + learned)
    if table.report.skipped_pages:
        notes.append(f'選定の scope が共有していた別の方向（歳入）の頁 {len(table.report.skipped_pages)} 頁は読んでいない。')
    return notes


def convert(inputs: list[dict], destination: Path, options: dict) -> dict:
    if len(inputs) != 1:
        raise ValueError('The generic builder converts one original per table')
    table = build_table(inputs[0], options)
    unread = [u for u in table.built.unowned if u['kind'] in OCR_GATES]
    if unread:
        raise ValueError(f'OCR pages have amounts left unread: {[(u["kind"], u["page"], u["box"]) for u in unread]}')
    return write_files(destination, options['table_id'], table)
