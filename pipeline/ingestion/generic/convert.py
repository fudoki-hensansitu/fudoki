"""The generic node builder as a converter: one selected text PDF's account scope to node and amount tables.

`convert(inputs, destination, options)` is the contract of every converter in
`ingestion/fiscal/layouts/`; the entry `fiscal/layouts/generic_text/convert.py` re-exports it. The declarations
are the account and the table ID (and `partial` for one volume of an account printed in several). The pages
are the selection's own scope of that account and direction, so nothing about a coordinate, a column or a
level name is written down.

The builder already produces node and amount tables, so the result is handed to `run.py` as a
`{'nodes': path, 'amounts': path}` descriptor (no wide table, no migration). Beside it the converter writes
the digit-coverage scope (`<table_id>.coverage.json`, `node_tables.coverage_sidecar`).

Money printed as a note (流用・充用・不用額・繰越明許費…) is laid on the 注記 axis, apart from the phases and the totals:
a node of kind (the shared dictionary's value) under the account it annotates, the note's own words as its
name, and an amount under the heading 注記金額. The builder keeps such amounts off the account itself, so a
note never adds to a sum. A note whose words give no kind stays unadopted, and its digits stop the coverage
check rather than becoming an amount of something.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
import hashlib
import json
from pathlib import Path
import re

from ingestion.generic import mixed, observe as observe_module, scan as scan_module
from ingestion.generic.patterns import building, document_quirk
from ingestion.generic.runtime import run_pages
from ingestion.generic.workflow import effective_settings
from ingestion.generic.headers import canonical
from ingestion.generic.layout import Glyph, is_amount, lines, normalize
from ingestion.generic.notes import kind_of
from ingestion.lib.node_tables import AMOUNT_COLUMNS, NODE_COLUMNS, coverage_regions, phase_dictionary, write_coverage_words
from ingestion.lib.parquet import write_parquet
from ingestion.paths import CACHE

NOTE_SEPARATOR = '／注記／'
# An account code joined by hyphens or dots (`02-01-02-15-11-01`, `40.15.25`): printed text in a transfer note's
# label, and amount-shaped to the coverage check, which never lets a hyphen-and-digits word be a label.
ACCOUNT_CODE = re.compile(r'[0-9０-９][-－―—.．][0-9０-９]')
TOTAL_ROW = re.compile(r'(?:合計|総計)$|^計$')
FOOTNOTE_MARK = re.compile(r'[※＊*][0-9]+')
# An item number printed with its separator (`1.`, `1.職員人件費`, `（1）消耗品費`): the builder keeps the number alone.
ITEM_NUMBER = re.compile(r'^[(（]?([0-9０-９]{1,4})(?:[)）]|[.．](?=$|[^0-9０-９]))')
# The 事業 number printed in brackets under a name (`【010111】`): an identifier, no amount.
# `…円）`: the end of a parenthetical remark that carries an amount of its own (a balance), no item's amount.
CLOSING_AMOUNT = re.compile(r'[0-9][0-9,]*(?:千)?円[)）]')
# A unit price times a count (`560,000円×1人×11月`), the way a wrapped line breaks it (`円×13人×`): the digits are a
# calculation, no amount. A price alone on its line (`12,600円`) is one only when the next line goes on with `×`.
PRICE = r'(?:[0-9][0-9,]*)?円'
COUNT = r'延?[0-9][0-9,]*(?:人|名|回|月|か月|日|件|台|個|世帯)?'
FORMULA = re.compile(rf'(?:{PRICE})?(?:×(?:{COUNT})?)+|{COUNT}(?:×(?:{COUNT})?)+')
LONE_PRICE = re.compile(r'[0-9][0-9,]*円')
SPACED_COUNT = re.compile(r'延[0-9][0-9,]*(?:人|名|回|月|か月|日|件|台|個|世帯)')
AMOUNT_TERM = re.compile(r'[0-9]{1,3}(?:,[0-9]{3})*')
BRACKET_CODE = re.compile(r'[【\[][0-9０-９]+[】\]]')
# A 事業's funding printed in brackets under its line (`（特定財源 400 一般財源 40,694）`, 八王子市): the split of the
# amount above by source, the 財源内訳 the table does not take in.
FUNDING_LINE = re.compile(r'[(（]特定財源.*一般財源.*[0-9][)）]')
# The part number a work's name ends with (`舗装補修工事(7-1)`): digits of a name, a hyphen between them.
NAME_PART_NUMBER = re.compile(r'[^0-9０-９(（][(（][0-9０-９]{1,2}[-－][0-9０-９]{1,2}[)）]')
RATIO_HEADER = re.compile(r'割合|比率|構成比|率$')
# A reckoning in the words of an explanation, its amount set with its own unit (`保険者負担分医療費 34,905,701千円`,
# `預託金額 1,600,000 千円`) or with the letter it is named by in the calculation (`年間費用額 40,830,874 Ａ`, 131229).
UNIT_AMOUNT = re.compile(r'[△▲]?[0-9][0-9,]*千円')
RECKONING_TAIL = re.compile(r'千円|[A-ZＡ-Ｚ]')
ZERO_MARK = re.compile(r'^0+$')


def scope_pages(source: dict, account: str, within: list | None = None) -> list[int]:
    """The physical pages the selection declares for the account (and the manifest's direction).

    `within` (the conversion's `pages`): the part of the scope this table reads, when one original prints
    several divisions' tables of the account one after another (281000: three committees in one volume)."""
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
    """The words as printed: a space where two words on a line are apart (`annotations.py` keeps a heading so)."""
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
    """The 注記 axis of a built table: nodes and their amounts (heading 注記金額), and the printed notes
    that no kind could be given (left unadopted: their digits stay in front of the coverage check).

    A note is a remark on an account's own line, or an amount kind printed inside an item whose label is a
    word of the shared annotation dictionary. A column whose printed heading ends in such a word
    (歳出総括／翌年度繰越額／繰越明許費) is a column of the table and never reaches here.
    Both leave the node's own amounts: a note is not part of any sum.
    """
    nodes, amounts, unresolved, dropped = [], [], [], set()
    codes = []  # words of a note's label that print a joined account code
    seen = set()
    for record in built.annotations:
        label = printed(record['label'])
        count = len(record['runs'])
        if count > 1 and len(label) % count == 0 and label == label[:len(label) // count] * count:
            label = label[:len(label) // count]  # one line of the same words for each amount (`予算額` ×3): that word is each note's label
        # The dictionary first; then what the account says (a reserve's remarks are 充用); then the
        # transfer words of a remark.
        kind = kind_of(label) or record.get('hint') or kind_of(label, words=record['kind'] == 'annotation')
        if (record['kind'] == 'annotation' and (notes := document_quirk('dropped_notes')) is not None
                and record.get('hint') in notes.module.REASONS):
            # The funding of the item (`（特定財源 9,533 一般財源 3,016,275）`), or its head count (`２６人`): no note on it.
            dropped_notes = built.__dict__.setdefault('dropped_notes', {})
            dropped_notes.setdefault(record['hint'], []).extend([*record['label'], *(g for run in record['runs'] for g in run)])
            if record['runs'] and label[:1] and label[:1] in '(（':
                # The bracket that closes the note may be one word with its last amount (`84,789）`, 132021 2023):
                # the amount's box takes in the bracket's character after it.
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
        # the item number printed before a joined code (`15.` `5.15へ流用`) is part of that account code's line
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
    # The remark amounts were laid on the account (`<header>／注記／<label>`) for the measurement tools; the
    # note replaces them. A remark whose kind is unknown also leaves the account: it is no amount of it.
    return nodes, amounts, unresolved, dropped, codes


def split_notes(built) -> tuple[list[dict], list[dict], list[dict], list[dict], list]:
    """Node amounts without the notes, the 注記 nodes and amounts, the notes left unadopted, and the
    account-code words printed in the labels of the notes that were laid."""
    nodes, amounts, unresolved, dropped, codes = lay_notes(built)
    # Two separately printed notes may have the same words under one subject. They are not
    # repeated subject amounts once both prints have their own note nodes. A missing print,
    # contradictory readings at one position, or an ordinary amount still keeps its conflict.
    position = lambda a: tuple(a[k] for k in ('physical_page', 'x0', 'y0', 'x1', 'y1'))
    identity = lambda a: (*position(a), normalize(a['amount_text']), a['unit_text'])
    # (A note `dropped_notes` keeps off the 注記 axis is printed on its own too.)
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
    """The amount bands in the page's own x (a spread's right page is moved back), with the page they are on, and
    the heights of the blocks they read when they read some blocks of the page only."""
    return [{'header': '／'.join(band.header), 'x_range': [band.x0 - band.offset, band.x1 - band.offset], 'page': band.page,
             **({'y_ranges': [list(extent) for extent in band.extents]} if band.extents else {})}
            for logical in logicals for band in logical.bands if band.kind == 'amount' and band.x0 - band.offset < band.x1 - band.offset]


def excluded_regions(built, logicals, codes, observed) -> list[dict]:
    """Printed digits the builder knows are not amounts, each with a kind of the shared vocabulary.

    - the account codes in a laid note's label (`02-01-02-15-11-01から流用`): 本文;
    - a ratio column (見出しが割合・率): 数量表, the whole column of that page;
    - a column the layout file declares excluded (`columns.<見出し>.excluded`): its kind and reason, the whole column;
    - a footnote mark (`※1`): 本文;
    - a number of zeros printed before a name (`00 一般会計繰出金`): the bullet of a remark drawn as digits, which
      the builder takes off the name (item numbers start from 1): 本文;
    - the 合計 row (歳出合計) and a 計 row (a subtotal): 総括;
    - an amount set with its own unit or a calculation's letter in an explanation (`34,905,701千円`, `40,830,874 Ａ`): 本文;
    - a frame that is no expenditure detail (no 款・項・目 column, no 予算現額・支出済額… column): 総括. On a spread its label is printed on the other physical page than its
      amounts, so the coverage check's own same-baseline rule cannot see the label.
    """
    regions = coverage_regions([(g.page, g.original, g.text) for g in codes], kind='本文',
                               reason='注記の文言に印字された流用元・流用先の科目コード。金額は注記金額として取り込み済み。')
    if (notes := document_quirk('dropped_notes')) is not None:
        for kind, glyphs in built.__dict__.get('dropped_notes', {}).items():
            regions += coverage_regions([(g.page, g.original, g.text) for g in glyphs], kind=kind,
                                        reason=notes.module.REASONS[kind])
    for logical in logicals:
        regions += logical.excluded  # the rows under another heading (`header.frame_headings`)
        for band in logical.bands:
            # The digits a column sets past its right rule (`overhang`) are still the column's.
            excluded = {k: v for k, v in (band.excluded or {}).items() if k != 'overhang'}
            right = band.x1 - band.offset + float((band.excluded or {}).get('overhang', 0))
            if band.excluded and band.extents:  # the column of some blocks of the page only: their boxes
                regions += [{**excluded, 'page': band.page, 'bbox': [band.x0 - band.offset, top, right, bottom]}
                            for top, bottom in band.extents if top < bottom]
            elif band.excluded:  # a column the layout file declares not taken in, with its kind and reason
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
    amount_x = defaultdict(list)  # page -> (x0, x1, top, bottom) of its amount columns: a reckoning is set in the words, not there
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
        # The lines of the subject column the workflow declares no 款・項・目 (a group of 款, a part of one printed again).
        for note in built.notes:
            line = uncounted.module.declared(uncounted.value, note.get('label')) \
                if note.get('kind') == 'total amount' and note.get('box') else None
            if line is not None:
                regions.append({'kind': line['kind'], 'reason': line['reason'], 'page': note['page'], 'bbox': list(note['box'])})
    return regions


def joined_columns(regions: list[dict]) -> list[dict]:
    """A declared column that inner rules cut into several bands (清瀬市の歳入の説明: the boxes of 調定見込額 and
    収入歩合 drawn in it, its amounts set across their rules), joined back into one x range per run of side-by-side
    bands of the same kind and reason: a word that straddles an inner rule is the column's too (a straddling word
    stays in scope for each band alone)."""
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
    """The words of every line that is a bracketed funding split (`（特定財源 0 一般財源 171,617）`)."""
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
    """The words of every run on a line (words touching each other) that is a unit price times counts."""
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
            # The terms set apart on their line: a price before the count it is paid for (`15,000円 延 94,200人`), and a
            # number before the `×` it is multiplied by (`268,062 × 0.8 ＝ 214,450`).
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
    """The digits of an amount a line sets with its own unit or a letter after it (`34,905,701千円`, `1,600,000 千円`,
    `40,830,874 Ａ`), and a monthly rate (`委員長 月 309,100円 1人`): a reckoning in a table whose amounts print no
    unit, never an amount of an item."""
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
                continue  # an amount column's own amount, set with a unit or a footnote mark
            if (UNIT_AMOUNT.fullmatch(joined) or (is_amount(joined) and RECKONING_TAIL.fullmatch(following))
                    or (LONE_PRICE.fullmatch(joined) and before in ('月', '月額'))):
                found += [(page.number, (w.x0, w.y0, w.x1, w.y1), w.text) for w in run]
    return found


def zero_marks(logicals) -> list[tuple]:
    """The first word of a band's line when it is only zeros and a name follows it on the line: the item
    numbers of the builder start from 1 (`tree._split_code`), so such a number is a bullet. A cell of an
    amount column that prints a lone 0 is no mark: nothing but amounts follows it in its band."""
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
    """The printed words inside the table's ruled frame: what digit coverage must account for.

    A page's title, its folio and a note outside the ruled frame are not cells of the table (every measured
    converter reads the table only). The frame keeps its header cells: the repeated 款・項・目 header is what
    confirms a continued page's codes. A band's rectangle is its rule-bounded strip from the frame's top to its
    last row, in the page's own x (a spread's right page is moved back).
    """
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
                # An item number printed with its separator (`1.` `1．`) is the number `1`: the separator is
                # punctuation, and the builder keeps the number without it.
                words.extend(_glued_amount_split(page.number, word))
    return words


BULLET_BEFORE_DIGIT = re.compile(r'^[〇○●◎□■◇◆・]+(?=[0-9０-９])')
GLUED_AMOUNT = re.compile(r'^(.*[^0-9,△▲])([△▲]?[0-9]{1,3}(?:,[0-9]{3})+)$')


def _glued_amount_split(page: int, word) -> list[tuple]:
    """A word printed with its amount touching its name (`…（会長1人・委員9人）134,200`) is two words when the
    name has digits of its own: the builder reads the amount apart (proportionally, as the printed word has
    no gap), and the name's digits are the name's."""
    text = ITEM_NUMBER.sub(r'\1', word.text)
    # A bullet before a count (`○1消耗品費`) is punctuation: the builder keeps the name without it.
    text = BULLET_BEFORE_DIGIT.sub('', text)
    found = GLUED_AMOUNT.match(text)
    if not found or not re.search(r'[0-9]', found.group(1)):
        return [(page, (word.x0, word.y0, word.x1, word.y1), text)]
    width = (word.x1 - word.x0) / len(text)
    cut = word.x0 + len(found.group(1)) * width
    return [(page, (word.x0, word.y0, cut, word.y1), found.group(1)), (page, (cut, word.y0, word.x1, word.y1), found.group(2))]


def observation_cache(source: dict, pages: list[int]) -> Path:
    """Local-only cache of the observation (words and rules). The key is the original's identity, the pages and the observation code."""
    page_key = hashlib.sha256(','.join(map(str, pages)).encode()).hexdigest()[:16]
    # The observation code is part of the key: a cache read after `observe.py` changed would hide the change.
    code_key = hashlib.sha256(Path(observe_module.__file__).read_bytes()).hexdigest()[:8]
    return CACHE / 'generic-observation' / f'{source["sha256"]}-{page_key}-{code_key}.json'


@dataclass
class Table:
    nodes: list[dict]          # the builder's nodes and the 注記 nodes
    amounts: list[dict]        # the builder's amounts (notes taken out) and the 注記 amounts
    unresolved: list[dict]     # notes with no kind in the shared dictionary: left unadopted
    excluded: list[dict]       # printed digits that are not amounts, as the coverage scope declares them
    built: object
    report: object
    observed: list
    logicals: list
    headings: dict = field(default_factory=dict)  # `{(printed heading path, heading kept): count}`
    plain_names: list = field(default_factory=list)  # names the settings declare to be items, not notes
    ocr_pages: list = field(default_factory=list)  # pages of a text original read from pinned OCR (`mixed.py`)


# What the gates of the OCR pages list in `built.unowned` (`build.run_pages`).
OCR_GATES = ('unread ink in amount column', 'unreadable declared amount cell', 'amount in a column of no kind',
             'unread strip seam')
# The options of a conversion that reread an OCR observation (`scan.read_pages`).
OCR_REREADS = ('amount_corrections', 'code_corrections', 'amount_readings', 'code_readings', 'name_readings', 'dropped_readings', 'unit_readings',
               'header_readings')


def check_ocr_rereads(options: dict, ocr_pages: list[int]) -> None:
    """The rereads of an OCR reading apply to the OCR pages only: declared without one, they would be noted and never applied."""
    declared = [key for key in OCR_REREADS if options.get(key)]
    declared += ['name_corrections'] if any('observation_id' in rule for rule in options.get('name_corrections', ())) else []
    if declared and not ocr_pages:
        raise ValueError(f'OCR rereads without OCR pages: {declared}')


def build_table(source: dict, options: dict, *, stop: bool = True) -> Table:
    """Everything the converter derives from one original, before anything is written."""
    with building(options.get('workflow')):
        return _build_table(source, options, stop=stop)


def _build_table(source: dict, options: dict, *, stop: bool = True) -> Table:
    if source.get('format') != 'pdf' or source.get('pdf_type') != 'text':
        raise ValueError('The generic builder reads text PDFs only')
    account = options['account']
    pages = scope_pages(source, account, options.get('pages'))
    layout = effective_settings(source, options, text_pdf=True)
    # Pages whose text layer is empty are declared as an OCR input of the conversion and read from its pinned
    # observation (`mixed.py`); the observation cache of the text layer is keyed by the pages it observes.
    ocr_numbers = mixed.numbers(source, pages)
    check_ocr_rereads(options, ocr_numbers)
    ocr = (ocr_numbers, lambda hook: scan_module.read_pages(source, options, layout, ocr_numbers, rule_hook=hook, keep_marks=True)) if ocr_numbers else None
    built, report, observed, logicals = run_pages(
        Path(source['path']), pages, observation_cache(source, [p for p in pages if p not in ocr_numbers]),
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
    # A block the reading cannot tell from the table it reads (`excluded_boxes`): its declared kind and reason.
    declared = [{k: v for k, v in box.items() if k != 'id'} for box in options.get('excluded_boxes', ())]
    return Table(all_nodes, all_amounts, unresolved, excluded_regions(built, logicals, codes, observed) + declared,
                 built, report, observed, logicals, headings, plain, ocr_numbers)


def continue_volume(nodes: list[dict], spec: dict) -> str:
    """A volume that starts inside a 目 or a 事業 the volume before opened (町田市 and 文京区 print their general
    account in volumes cut anywhere): its first rows are parts of rows it does not print. They are read with no
    parent, or under the 款・項 the volume prints again as running titles over its first page (文京区). The 款・項・目
    and the 事業 rows above them are declared (`continued_rows`); the ones the volume does not print are put at the
    head with no amount, on the first page, and the rows read at the head are put under the last of them. A 事業 row
    declared with `children` takes only that many of the head rows (in reading order), and the rest go under the row
    above it: the volume goes on to the 事業's siblings. The rows with no amount identify with the volume before's
    rows (`continued` in the dbt rows model). Returns the note of what was put."""
    def node_key(page: int, box: tuple[float, float, float, float], axis: str) -> str:
        return 'n-' + hashlib.sha256(f'{page}:{box[0]:.2f}:{box[1]:.2f}:{axis}'.encode()).hexdigest()[:24]
    subject = next((n['axis_header'] for n in nodes if n.get('level_header') in ('款', '項', '目')), None)
    first = min(n['physical_page'] for n in nodes)
    heads = [n for n in nodes if n['parent_node_key'] is None and n['axis_header'] != subject]
    printed: list[dict] = []  # the 款・項 the volume prints again over its first page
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
    # (a volume that starts at a 目 declares only its 款・項: the 目 goes under them, and no row is read at the head)
    at_subject = len(spec['subjects']) < 3 and not spec['rows']
    if subject is None or not (heads or at_subject):
        raise ValueError('continued_rows: the volume reads no row at the head with no parent')
    if spec['rows'] and any(n['axis_header'] != heads[0]['axis_header'] for n in heads):
        raise ValueError('continued_rows: the rows with no parent are on more than one axis')
    # Rows read with no parent are on the first page, or all on the page after it (the right page of a spread, where
    # a scan prints the 節: 多摩市 R2 決算). (Under the 款・項 the volume prints again, the rows are the 目's until
    # the first 目 the volume prints, over as many spreads as it runs.)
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
    # A 項 or 目 the volume prints under the 款・項 it does not print (多摩市 R2 決算: the volume opens with the 目's
    # 節 and then the next 項 and its siblings) goes under the last row read one level above it, a declared one
    # until the volume prints its own: the builder left it with no parent, or under a row no level above it.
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
                     'physical_page': first, 'x0': box[0], 'y0': box[1], 'x1': box[2], 'y1': box[3]})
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
    """Names the text layer or OCR misread, put back to what the original prints (`name_corrections` of the
    conversion's options, each checked on the rendered page). A rule names the page, the code and the name as
    read (and its top `y` in points when the same misread repeats on the page); it must find exactly that one
    node, or the conversion stops. When none is found but exactly one node there already prints the corrected
    name (the shared variant table `ocr_variant_chars.json` made the fix first), the rule is passed and noted. A breakdown item's misread number
    (`corrected_code`) is put right with it: the item's place in the tree never depended on it. A null
    `corrected_code` takes the number off a name that begins with a digit (`6次産業化…` read as `6`)."""
    notes = []
    for rule in rules or ():
        at = lambda n, name: n['physical_page'] == rule['page'] and n['name_text'] == name \
            and n['code_text'] == rule.get('code') and ('y' not in rule or abs(n['y0'] - rule['y']) <= 3)
        found = [n for n in nodes if at(n, rule['observed_name'])]
        # (the reading may print the number apart by itself now: `1年金総務費` read as `1` and `年金総務費`)
        done = lambda n: at(n, rule['corrected_name']) if 'corrected_code' not in rule else \
            n['physical_page'] == rule['page'] and n['name_text'] == rule['corrected_name'] \
            and n['code_text'] == rule['corrected_code'] and ('y' not in rule or abs(n['y0'] - rule['y']) <= 3)
        if not found and len([n for n in nodes if done(n)]) == 1:
            notes.append(f'{rule["observed_name"]}→{rule["corrected_name"]}（' + ('字形表' if 'corrected_code' not in rule else '読み')
                         + 'で直っていた）')
            continue
        if len(found) != 1:
            raise ValueError(f'A name correction must find one node: {rule["id"]} ({len(found)})')
        found[0]['name_text'] = rule['corrected_name']
        if 'corrected_code' in rule:
            found[0]['code_text'] = rule['corrected_code']
        code = rule['corrected_code'] if 'corrected_code' in rule else rule.get('code')
        notes.append(f'{rule.get("code") or ""}{rule["observed_name"]}→{code or ""}{rule["corrected_name"]}')
    return notes


def correct_parents(nodes: list[dict], rules: list[dict] | None) -> list[str]:
    """Items the reading put under the wrong parent because the original prints them out of line with it
    (`parent_corrections`, each checked on the rendered page): 武蔵村山市の歳入 R6 prints the 節 of a 目 on the right
    page of a spread 15pt higher than the 目 on the left page, at the height of the 目 above. A rule names the item and
    its parent by page, code and name; each must find exactly one node, or the conversion stops."""
    notes = []
    for rule in rules or ():
        def one(page, code, name, what, axis=None):
            # (`axis` tells a 目 from the 節 under it that prints the same code and name, 東京都 R7 と場会計 p93)
            found = [n for n in nodes if n['physical_page'] == page and n['code_text'] == code and n['name_text'] == name
                     and (axis is None or n['axis_header'] == axis)]
            if len(found) != 1:
                raise ValueError(f'A parent correction must find one {what}: {rule["id"]} ({len(found)})')
            return found[0]
        child = one(rule['page'], rule['code'], rule['name'], 'item', rule.get('axis'))
        # (`parent_axis` tells a 目 from the 節 under it that prints the same code and name, 132292 R8 介護保険の歳入 p11)
        parent = one(rule['parent_page'], rule['parent_code'], rule['parent_name'], 'parent', rule.get('parent_axis'))
        child['parent_node_key'] = parent['node_key']
        notes.append(f'{rule["page"]}頁 {rule["code"] or ""}{rule["name"]}→{rule["parent_code"] or ""}{rule["parent_name"]}の下')
    return notes


def fine_sections(nodes: list[dict]) -> None:
    """The items printed under a 節 in the 節 column (`10 需用費` / `1 消耗品費`) are 細節 of it, not 節: the 節
    axis holds the legal 節 only (`int_fiscal__expenditure_setsu` names each of its nodes). They go on an axis of
    their own, parent unchanged, depth counted from that axis."""
    for node in nodes:
        if node['axis_header'] == '節' and node['depth'] >= 2:
            node['axis_header'] = '細節'
            node['depth'] -= 1


def canonical_headings(amounts: list[dict], nodes: list[dict], document_kind: str,
                       header: dict | None = None) -> tuple[list[dict], dict]:
    """The amounts with a heading path the shared dictionary does not know, brought to the heading they print
    (`ingestion/generic/headers.py`). Returns the amounts and what was changed, `{(printed, kept): count}`."""
    known = {label for kind, label in phase_dictionary() if kind in ('', document_kind)}
    axis = {n['node_key']: n['axis_header'] for n in nodes}
    level = {n['node_key']: n['level_header'] for n in nodes}
    changed: Counter = Counter()
    # A table that prints 予算現額 as a column of its own may print the columns it is made of flat beside it, with no
    # 予算現額 over them (131199: 当初予算額・補正予算額・…・予算現額): such a column is the dictionary's 予算現額／….
    current = any(a['header_path'] == '予算現額' for a in amounts)
    for amount in amounts:
        path = canonical(amount['header_path'], axis.get(amount['node_key']), known,
                         bool((header or {}).get('kind_by_characters')), (header or {}).get('_headers_pattern'))
        if (current and '／' not in path and path not in known
                and f'予算現額／{path}' in known):
            path = f'予算現額／{path}'
        if path == '金額' and axis.get(amount['node_key']) == '科目' and level.get(amount['node_key']):
            # A 款・項・目 row that prints its total in the 節 金額 column: the column of that level (`科目／款`).
            path = f"科目／{level[amount['node_key']]}"
        if path != amount['header_path']:
            changed[(amount['header_path'], path)] += 1
            amount['header_path'] = path
    return amounts, changed


def write_files(destination: Path, table_id: str, table: Table) -> dict:
    """The node and amount tables and the coverage scope of one built table."""
    destination = Path(destination)
    nodes_path = destination / f'{table_id}-nodes.parquet'
    amounts_path = destination / f'{table_id}-amounts.parquet'
    pick = lambda columns, rows: [{c.name: row[c.name] for c in columns} for row in rows]
    write_parquet(nodes_path, pick(NODE_COLUMNS, table.nodes), columns=NODE_COLUMNS)
    write_parquet(amounts_path, pick(AMOUNT_COLUMNS, table.amounts), columns=AMOUNT_COLUMNS)
    # The coverage sidecar is named after the table, not its files: `run.py` and `verify` look for it so.
    write_coverage_words(destination / f'{table_id}.parquet', frame_words(table.observed, table.logicals),
                         amount_columns=amount_columns(table.logicals), excluded_regions=table.excluded,
                         plain_names=table.plain_names)
    return {table_id: {'nodes': nodes_path, 'amounts': amounts_path, 'notes': receipt_notes(table)}}


def receipt_notes(table: Table) -> list[str]:
    """What the receipt says of how the table was read (the unit and its check, the tree, the notes)."""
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
    # As the scan converter: what OCR left unread in the amount columns of an OCR page stops the table (`run_pages`).
    unread = [u for u in table.built.unowned if u['kind'] in OCR_GATES]
    if unread:
        raise ValueError(f'OCR pages have amounts left unread: {[(u["kind"], u["page"], u["box"]) for u in unread]}')
    return write_files(destination, options['table_id'], table)
