from __future__ import annotations

from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
from functools import cache
import re

from ingestion.generic import layout
from ingestion.generic.layout import SIGNS, _frames, _header_bottom, normalize
from dataclasses import replace
from ingestion.generic.observe import Page, Rule, Word
from ingestion.generic.patterns import building, document_quirk, quirk
from ingestion.generic.workflow import read_layout
from ingestion.lib import pdf_rules
from ingestion.lib.ocr_ink import superseded
from ingestion.lib.ocr_names import (AmountDictionary, AmountRule, correct_amount, correct_name, correct_variant_chars,
                                     load_name_dictionary, load_variant_chars)

MINUS = re.compile(r'^[AΔ▲−–-]\s*(?=[0-9][0-9,.\s]*(?![0-9,.\s])(?:[^\w]|$))')
NUMBER = re.compile(r'△?[0-9][0-9,.]*')
AMOUNT = re.compile(r'△?[0-9]{1,3}([,.][0-9]{3})+|△?[0-9]{4,}')
GROUPED = re.compile(r'△?[0-9]{1,3}([,.][0-9]{3})+')
JOIN_GAP = .6
HEADER_NAMES = Path(__file__).with_name('scan_header_corrections.json')


@cache
def header_names():
    return load_name_dictionary(HEADER_NAMES)


def header_path(header: tuple[str, ...]) -> tuple[str, ...]:
    corrected = [correct_name(part, header_names())['corrected_name'] for part in header]
    return tuple(part for index, part in enumerate(corrected)
                 if not (part == '額' and index and corrected[index - 1].endswith('額')))


def _layout(observed: list[Page], columns: dict | None, *, spread: dict | None = None,
            header: dict | None = None) -> list:
    found = read_layout(observed, columns=columns, spread=spread, header=header)
    for logical in found:
        logical.ocr = True
        for band in logical.bands:
            band.header = header_path(band.header)
        for band, following in reversed(list(zip(logical.bands, logical.bands[1:]))):
            if not band.header and band.kind == 'label' and following.kind == 'label' and following.header:
                band.header = following.header
        for band in logical.bands:
            setting = (columns or {}).get('／'.join(band.header), {})
            band.kind = setting.get('kind', band.kind)
            band.axis_header = setting.get('axis_header', band.axis_header)
    return found


def _text(raw: str) -> str:
    text = MINUS.sub('△', raw.strip().replace('，', ','))
    numeric = re.sub(r'\s+', '', text).replace('、', ',')
    if NUMBER.fullmatch(numeric):
        text = numeric
    if NUMBER.fullmatch(text) and re.search(r'[0-9][,.]?[0-9]', text):
        sign = '△' if text.startswith('△') else ''
        digits = re.sub(r'[^0-9]', '', text)
        if not digits.startswith('0') or len(digits) == 1:
            return sign + f'{int(digits):,}'
    return text


def _amount(text: str) -> bool:
    return bool(AMOUNT.fullmatch(_text(text)))


RUN_TOGETHER = re.compile(r'[△▲−–-]?[0-9]{1,3}(?:,[0-9]{3})+|0(?=[1-9△▲−–-])')


def _split(word: Word, cuts: list[float]) -> list[Word]:
    inside = [x for x in cuts if word.x0 + 1 < x < word.x1 - 1]
    if (grouped := document_quirk('code_after_amount')) is not None and grouped.module.cuts_after_group(grouped.value):
        inside = sorted(set(inside))
    if not inside or len(word.text) < 2:
        return [word]
    pieces, start, used = [], word.x0, 0
    width = (word.x1 - word.x0) / len(word.text)
    if _amount(word.text) and (GROUPED.fullmatch(re.sub(r'\s+', '', word.text))
                               or all(x - word.x0 < width for x in inside)):
        return [word]
    if (across := document_quirk('two_digit_codes_over_rules')) is not None \
            and (code := across.module.across(word, inside, across.value)) is not None:
        return code[:1] + (_split(code[1], cuts) if len(code) > 1 else [])
    after = document_quirk('code_after_amount') if len(inside) == 1 else None
    if (NUMBER.fullmatch(_text(word.text)) and len(_text(word.text)) >= 3
            and all(word.x1 - x < width for x in inside)):
        return [word] if _amount(word.text) else [Word(word.text, word.x0, word.y0, min(inside), word.y1)]
    if after is not None and after.module.overrun(_text(word.text), word.x1 - inside[0], width):
        return [Word(word.text, word.x0, word.y0, inside[0], word.y1)]
    joined = re.sub(r'\s+', '', word.text)
    together = RUN_TOGETHER.findall(joined)
    if len(together) == len(inside) and ''.join(together) == joined and len(inside) > 1 \
            and (padded := document_quirk('padded_runs')) is not None:
        inside = padded.module.inside(word, inside, width)
    if after is not None and (cut := after.module.pieces(joined, after.value)) is not None:
        return [Word(cut[0], word.x0, word.y0, inside[0], word.y1), Word(cut[1], inside[0], word.y0, word.x1, word.y1)]
    if len(together) == len(inside) + 1 and ''.join(together) == joined:
        edges = [word.x0, *inside, word.x1]
        return [Word(text, edges[i], word.y0, edges[i + 1], word.y1) for i, text in enumerate(together)]
    for x in [*inside, word.x1]:
        end = len(word.text) if x == word.x1 else max(used, min(len(word.text), round((x - word.x0) / width)))
        if end > used:
            pieces.append(Word(word.text[used:end], start, word.y0, x, word.y1))
        start, used = x, end
    if len(pieces) == 1 and pieces[0].text == word.text and _amount(word.text):
        return [word]
    return pieces


PADDLE_REACH = 1.5
STACKED_SHARE = .5
DASHES = '一-－ー—―‐−'
NUMERIC_RUN = re.compile(r'[△▲−–-]?[0-9][0-9,]*|,+|[△▲−–-]')


def _paddle_pieces(line: dict, children: list[Word], corrected: bool, cuts: list[float] = ()) -> list[Word] | None:
    if corrected:
        return None
    spelled, printed = ''.join(c.text for c in children), re.sub(r'\s+', '', line['raw_text'])
    if re.sub(r'\s+', '', spelled) != printed and len(re.sub(r'\s+', '', spelled)) == len(printed) \
            and all(c.text == re.sub(r'\s+', '', c.text) for c in children):
        position, fixed = 0, []
        for child in children:
            fixed.append(Word(printed[position:position + len(child.text)], child.x0, child.y0, child.x1, child.y1))
            position += len(child.text)
        children = fixed
    if re.sub(r'\s+', '', ''.join(c.text for c in children)) != re.sub(r'\s+', '', line['raw_text']):
        tail = max(children, key=lambda c: c.x0, default=None)
        text = line['raw_text'].rstrip()
        if tail is not None and tail.text == '円' and text.endswith('円') and len(_text(text)) > 1:
            x0, y0, x1, y1 = line['bbox_pdf_pt']
            return [Word(text[:-1], x0, y0, tail.x0, y1), tail]
        return None
    ordered: list[Word] = []
    for child in children:
        if not child.text.strip():
            continue
        crossing = [x for x in cuts if child.x0 < x < child.x1]
        share = lambda x: round((x - child.x0) / ((child.x1 - child.x0) / max(1, len(child.text))))
        if (ordered and ordered[-1].text == ',' and re.fullmatch(r'[0-9]{4,}', child.text)
                and crossing and (any(share(x) != 3 for x in crossing)
                                  or ((after := document_quirk('code_after_amount')) is not None
                                      and after.module.cuts_after_group(after.value)))):
            width = (child.x1 - child.x0) / len(child.text)
            edge = child.x0 + 3 * width
            if (ends := document_quirk('grouped_ends_at_rule')) is not None:
                edge = ends.module.edge(edge, crossing)
            ordered.append(Word(child.text[:3], child.x0, child.y0, edge, child.y1))
            child = Word(child.text[3:], edge, child.y0, child.x1, child.y1)
        elif (re.fullmatch(r'0[0-9]+', child.text) and crossing
              and not (ordered and ordered[-1].text == ',')):
            edge = child.x0 + (child.x1 - child.x0) / len(child.text)
            ordered.append(Word('0', child.x0, child.y0, edge, child.y1))
            child = Word(child.text[1:], edge, child.y0, child.x1, child.y1)
        if ordered and child.x0 < ordered[-1].x0:
            child = Word(child.text, min(ordered[-1].x1, child.x1), child.y0, child.x1, child.y1)
        ordered.append(child)
    merged: list[Word] = []
    gap = float(spaced.value) if (spaced := document_quirk('spaced_digits')) is not None else JOIN_GAP
    if spaced is not None:
        ordered = [spaced.module.half_width(child) for child in ordered]
    for child in ordered:
        last = merged[-1] if merged else None
        if (last is not None and NUMERIC_RUN.fullmatch(_text(child.text)) and NUMERIC_RUN.fullmatch(_text(last.text))
                and not any(last.x1 - min(2, (last.x1 - last.x0) / 2) < x <= child.x0 + PADDLE_REACH for x in cuts)
                and child.x0 - last.x1 <= (2 * gap if last.text.endswith(',') or child.text.startswith(',')
                                           or re.fullmatch(r'[△▲−–-]', _text(last.text)) else gap)
                * max(last.y1 - last.y0, child.y1 - child.y0)):
            merged[-1] = Word(last.text + child.text, last.x0, min(last.y0, child.y0), max(last.x1, child.x1),
                              max(last.y1, child.y1))
        else:
            merged.append(child)
    joined: list[Word] = []
    for word in merged:
        if joined and re.search(r'[0-9]\.[0-9]', joined[-1].text) and not NUMERIC_RUN.fullmatch(_text(word.text)):
            last = joined[-1]
            joined[-1] = Word(last.text + word.text, last.x0, min(last.y0, word.y0), max(last.x1, word.x1), max(last.y1, word.y1))
        else:
            joined.append(word)
    merged = joined
    if (len(merged) == 1 and re.fullmatch(r'[0-9]{2,}', merged[0].text) and document_quirk('dotted_column_rules') is not None
            and any(merged[0].x0 < x < merged[0].x1 for x in cuts)):
        return merged
    if len(merged) < 2:
        return None
    x0, _, x1, _ = line['bbox_pdf_pt']
    first, last = merged[0], merged[-1]
    if not any(x0 + 1 < x <= first.x0 + PADDLE_REACH for x in cuts):
        merged[0] = Word(first.text, min(x0, first.x0), first.y0, first.x1, first.y1)
    if not any(last.x1 - PADDLE_REACH <= x < x1 - 1 for x in cuts):
        merged[-1] = Word(last.text, last.x0, last.y0, max(x1, last.x1), last.y1)
    return merged


def _cell_words(pieces: list[Word], cuts: list[float], reach: float = 0) -> list[Word]:
    words: list[Word] = []
    ordered = sorted((p for w in pieces for p in _split(w, cuts)), key=lambda w: w.x0)
    short = document_quirk('short_amounts_at_line_end')
    for piece in ordered:
        if words:
            last = words[-1]
            height = max(last.y1 - last.y0, piece.y1 - piece.y0)
            digits = bool(NUMBER.fullmatch(_text(last.text)) and NUMBER.fullmatch(_text(piece.text)))
            pad = min(2, (last.x1 - last.x0) / 2) if digits else 0
            same_cell = not any(last.x0 + pad + reach < x <= piece.x0 + reach for x in cuts)
            amount_with_text = _amount(last.text) != _amount(piece.text) and not (
                NUMBER.fullmatch(_text(last.text)) and NUMBER.fullmatch(_text(piece.text)))
            if short is not None and piece is ordered[-1] and short.module.ends_line(last.text, piece.text):
                amount_with_text = True
            stacked = min(last.y1, piece.y1) - max(last.y0, piece.y0) < STACKED_SHARE * min(last.y1 - last.y0, piece.y1 - piece.y0)
            if same_cell and piece.x0 - last.x1 <= JOIN_GAP * height and not amount_with_text and not stacked:
                words[-1] = Word(last.text + piece.text, last.x0, min(last.y0, piece.y0), piece.x1,
                                 max(last.y1, piece.y1))
                continue
        words.append(piece)
    def shown(index: int, word: Word) -> str:
        following = words[index + 1] if index + 1 < len(words) else None
        if (following is not None and re.fullmatch(r'[0-9]{5,}', word.text.strip()) and following.x0 - word.x1 < 12
                and len(re.findall(r'[^\W\d_]', following.text)) >= 3):
            return word.text.strip()
        return _text(word.text)
    return [Word(shown(i, w), w.x0, w.y0, w.x1, w.y1) for i, w in enumerate(words) if w.text.strip()]


def short_rows(pdf: Path, detected: pdf_rules.PageRules, dark: int = pdf_rules.DARK,
               staircase: bool = False, row_columns: bool = False) -> pdf_rules.PageRules:
    from dataclasses import replace
    import numpy as np
    if len(detected.vertical) < 2:
        return detected
    image = pdf_rules.render(pdf, detected.page)
    scale = pdf_rules.DPI / 72
    vertical = sorted(detected.vertical, key=lambda r: r.position)
    skewed = document_quirk('skewed_cell_rows')
    runs = []
    for left, right in (skewed.module.pairs(vertical) if skewed is not None else zip(vertical, vertical[1:])):
        top, bottom = max(left.start, right.start), min(left.end, right.end)
        x0, x1 = round(left.position * scale), round(right.position * scale)
        if top >= bottom or x1 <= x0:
            continue
        y0, y1 = max(0, round(top * scale)), min(image.shape[0], round(bottom * scale))
        cell = image[y0:y1, x0:x1 + 1] < dark
        joined = skewed.module.joined(cell) if skewed is not None else np.all(cell, axis=1)
        runs.extend((y0 + int(y), x0, x1 + 1) for y in np.flatnonzero(joined))
    found = pdf_rules._merge(runs, 1 / scale)
    extra = [r for r in found if not any(abs(old.position - r.position) <= 1
             and old.start <= r.start + 1 and r.end <= old.end + 1 for old in detected.horizontal)]
    horizontal = sorted([*detected.horizontal, *extra], key=lambda r: (r.position, r.start))
    columns = []
    gapped = document_quirk('gapped_column_rules')
    for x in sorted({round(r.position, 1) for r in vertical}) if staircase else ():
        across = [r for r in horizontal if r.start - 1 <= x <= r.end + 1]
        for upper, lower in zip(across, across[1:]):
            top, bottom = upper.position, lower.position
            if bottom - top < 2:
                continue
            if any(abs(r.position - x) <= 1 and r.start <= top + 1 and bottom - 1 <= r.end for r in vertical):
                continue
            px, y0, y1 = round(x * scale), round(top * scale) + 1, round(bottom * scale)
            strip = image[y0:y1, max(0, px - 1):px + 2] < dark
            if y1 > y0 and (np.any(np.all(strip, axis=0)) or (gapped is not None and gapped.module.inked(strip))):
                columns.append(pdf_rules.Rule(x, top, bottom, vertical[0].thickness))
    for upper in horizontal if row_columns else ():
        lower = next((r for r in horizontal if r.position > upper.position + 1
                      and min(upper.end, r.end) - max(upper.start, r.start) > 2), None)
        if lower is None:
            continue
        left, right = max(upper.start, lower.start), min(upper.end, lower.end)
        y0, y1 = round(upper.position * scale) + 1, round(lower.position * scale)
        if lower.position - upper.position < 2 or right - left < 2 or y1 <= y0:
            continue
        x0 = round(left * scale)
        inked = np.all(image[y0:y1, x0:round(right * scale) + 1] < dark, axis=0)
        edges = np.flatnonzero(np.diff(np.concatenate(([0], inked.astype(int), [0]))))
        for start, end in zip(edges[::2], edges[1::2]):
            x = float(x0 + (start + end - 1) / 2) / scale
            if end - start > 4 or any(abs(r.position - x) <= 1 and r.start <= upper.position + 1
                                      and lower.position - 1 <= r.end for r in [*vertical, *columns]):
                continue
            columns.append(pdf_rules.Rule(round(x, 1), upper.position, lower.position, vertical[0].thickness))
    return replace(detected, horizontal=tuple(horizontal),
                   vertical=tuple(sorted([*detected.vertical, *columns], key=lambda r: (r.position, r.start))))


LEADING_MARK = re.compile(r'[◎○〇●•・]')


def with_mark(item: dict, pieces: list[Word] | None) -> list[Word] | None:
    mark = LEADING_MARK.match(item['raw_text'].strip())
    if not pieces or not mark:
        return pieces
    first = min(pieces, key=lambda w: w.x0)
    left = item['bbox_pdf_pt'][0]
    if LEADING_MARK.match(first.text) or first.x0 - left < 1:
        return pieces
    text = '・' if mark.group() == '•' else mark.group()
    return [Word(text + first.text, left, first.y0, first.x1, first.y1), *[p for p in pieces if p is not first]]


def page(observation_page: dict, pdf: Path, corrections: AmountDictionary | None = None,
         used: set[str] | None = None, detected: pdf_rules.PageRules | None = None, keep_marks: bool = False,
         row_gaps: bool = False, line_pieces: bool = False) -> Page:
    number = observation_page['page_number']
    detected = detected or pdf_rules.detect(pdf, number)
    rules = [Rule(r.position, r.start, r.position, r.end) for r in detected.vertical]
    rules += [Rule(r.start, r.position, r.end, r.position) for r in detected.horizontal]
    cuts = sorted(r.position for r in detected.vertical)
    gone = superseded(observation_page)
    if (unfounded := document_quirk('unfounded_supersessions')) is not None:
        gone -= unfounded.module.kept(observation_page)
    if (strips := document_quirk('strip_rereads')) is not None:
        gone |= strips.module.rereads(observation_page, gone)
    if (rule_pieces := document_quirk('rule_pieces_as_digits')) is not None:
        gone |= rule_pieces.module.pieces(observation_page, cuts)
    readings = [(index, o) for index, region in enumerate(observation_page['regions']) for o in region['observations']
                if o['kind'] == 'region' and o['id'] not in gone and o.get('bbox_pdf_pt')]
    complete = [(region, o) for region, o in readings if _amount(o['raw_text'])
                and not any(o['bbox_pdf_pt'][0] + 1 < x < o['bbox_pdf_pt'][2] - 1 for x in cuts)]
    declared = {r.observation_id for r in corrections.rules if r.page == number} if corrections else set()
    fragments = {o['id'] for region, o in readings if _text(o['raw_text']) in (',', '、') and o['id'] not in declared
                 and any(region != other and ',' in _text(full['raw_text'])
                         and full['bbox_pdf_pt'][0] - 1 <= o['bbox_pdf_pt'][0]
                         and full['bbox_pdf_pt'][1] - 1 <= o['bbox_pdf_pt'][1]
                         and o['bbox_pdf_pt'][2] <= full['bbox_pdf_pt'][2] + 1
                         and o['bbox_pdf_pt'][3] <= full['bbox_pdf_pt'][3] + 1 for other, full in complete)}
    marks = [(region, o) for region, o in readings if len(o['raw_text'].strip()) == 1
             and not any(c.isdigit() for c in o['raw_text']) and o['raw_text'] != '円']
    fragments |= {o['id'] for region, o in marks if o['id'] not in declared
                  and any(region != other and full['id'] != o['id']
                          and full['bbox_pdf_pt'][0] - 1 <= o['bbox_pdf_pt'][0] and full['bbox_pdf_pt'][1] - 1 <= o['bbox_pdf_pt'][1]
                          and o['bbox_pdf_pt'][2] <= full['bbox_pdf_pt'][2] + 1 and o['bbox_pdf_pt'][3] <= full['bbox_pdf_pt'][3] + 1
                          and (full['bbox_pdf_pt'][2] - full['bbox_pdf_pt'][0]) * (full['bbox_pdf_pt'][3] - full['bbox_pdf_pt'][1])
                          > (o['bbox_pdf_pt'][2] - o['bbox_pdf_pt'][0]) * (o['bbox_pdf_pt'][3] - o['bbox_pdf_pt'][1])
                          for other, full in marks)}
    gone |= fragments
    if (after := document_quirk('code_after_amount')) is not None:
        trimmed = after.module.read_twice([o for _, o in readings if o['id'] not in gone],
                                          sorted(set(cuts)) if after.module.cuts_after_group(after.value) else cuts,
                                          after.module.cuts_after_group(after.value))
        gone |= {o['id'] for region in observation_page['regions'] for o in region['observations']
                 if o.get('parent_id') in trimmed}
    else:
        trimmed = {}
    words: list[Word] = []
    for region in observation_page['regions']:
        items = [o for o in region['observations'] if o['id'] not in gone
                 and o.get('parent_id') not in fragments and o['bbox_pdf_pt'] and o['raw_text'].strip()]
        items = [{**o, 'raw_text': trimmed[o['id']][0], 'bbox_pdf_pt': trimmed[o['id']][1]} if o['id'] in trimmed else o
                 for o in items]
        corrected_regions = set()
        corrected_word_parents = set()
        if corrections:
            fixed = []
            declared = {r.observation_id for r in corrections.rules if r.page == number}
            for item in items:
                if item['id'] in declared:
                    result = correct_amount(item['raw_text'], page=number, observation_id=item['id'], dictionary=corrections)
                    item = {**item, 'raw_text': result['corrected_amount']}
                    if used is not None:
                        used.add(result['rule_id'])
                    if item['kind'] == 'region':
                        corrected_regions.add(item['id'])
                    elif item.get('parent_id'):
                        corrected_word_parents.add(item['parent_id'])
                fixed.append(item)
            items = fixed
        parts: dict[str, list[Word]] = {}
        for item in items:
            if item['kind'] == 'word' and item.get('parent_id'):
                parts.setdefault(item['parent_id'], []).append(Word(item['raw_text'], *item['bbox_pdf_pt']))
        for item in items:
            if item['kind'] == 'region':
                pieces = None if item['id'] in corrected_regions else parts.get(item['id'])
                whole = _text(item['raw_text'])
                reach = 0
                if item.get('attempt_id') and pieces is not None:
                    children = pieces
                    pieces = _paddle_pieces(item, pieces, item['id'] in corrected_word_parents,
                                            line_cuts(detected, item['bbox_pdf_pt']) if row_gaps and line_pieces else cuts)
                    reach = PADDLE_REACH if pieces else 0
                    if pieces is None and (padded := document_quirk('padded_number_boxes')) is not None \
                            and (word := padded.module.inside(item, children, cuts)) is not None:
                        pieces = [word]
                if (pieces and item['id'] not in corrected_word_parents and NUMBER.fullmatch(whole)
                        and whole != _text(''.join(p.text for p in pieces))
                        and not any(item['bbox_pdf_pt'][0] + 1 < x < item['bbox_pdf_pt'][2] - 1 for x in cuts)):
                    pieces = None
                if keep_marks and stacked(item, parts.get(item['id'])):
                    words += parts[item['id']]
                    continue
                if keep_marks:
                    pieces = with_mark(item, pieces)
                if pieces and (spaced := document_quirk('spaced_ocr_codes')) is not None \
                        and (cut := spaced.module.split(pieces)) is not None:
                    words += [w for part in cut for w in _cell_words(part, line_cuts(detected, item['bbox_pdf_pt']) if row_gaps else cuts, reach)]
                    continue
                words += _cell_words(pieces or [Word(item['raw_text'], *item['bbox_pdf_pt'])],
                                     line_cuts(detected, item['bbox_pdf_pt']) if row_gaps else cuts, reach)
    if (nested := document_quirk('nested_subject_boxes')) is not None:
        words = nested.module.snap(words, detected.vertical)
    if (repeats := document_quirk('bracketed_repeats')) is not None:
        words = repeats.module.dropped(words, detected)
    if (unbracketed := document_quirk('unbracketed_repeats')) is not None:
        words = unbracketed.module.dropped(words, detected, unbracketed.value)
    if (marks := document_quirk('unread_marks')) is not None:
        words = marks.module.marked(words, pdf, number, cuts)
    if (edges := document_quirk('page_edge_rules')) is not None:
        words = edges.module.inside(words, detected)
    return Page(number, detected.width, detected.height, drop_covered_digits(words), rules)


def stacked(item: dict, pieces: list[Word] | None) -> bool:
    x0, y0, x1, y1 = item['bbox_pdf_pt']
    return bool(pieces) and len(pieces) > 1 and y1 - y0 > 1.5 * (x1 - x0) and all(
        len(p.text) == 1 for p in pieces) and all(b.y0 >= (a.y0 + a.y1) / 2 for a, b in zip(pieces, pieces[1:]))


def line_cuts(detected: pdf_rules.PageRules, box: list[float] | None) -> list[float]:
    if not box:
        return sorted(r.position for r in detected.vertical)
    middle = (box[1] + box[3]) / 2
    return sorted({r.position for r in detected.vertical if r.start <= middle <= r.end})


def drop_covered_digits(words: list[Word]) -> list[Word]:
    amounts = [w for w in words if AMOUNT.fullmatch(_text(w.text))]
    def covered(word: Word) -> bool:
        text = _text(word.text)
        if not re.fullmatch(r'[0-9]{1,2}', text):
            return False
        return any(other is not word and len(_text(other.text)) > len(text)
                   and (_text(other.text).endswith(text) or _text(other.text).startswith(text))
                   and other.x0 - 1 <= word.x0 and word.x1 <= other.x1 + 1
                   and min(word.y1, other.y1) - max(word.y0, other.y0) >= .6 * (word.y1 - word.y0)
                   for other in amounts)
    return [w for w in words if not covered(w)]


def _header(page: Page, every: bool = False) -> list[tuple[list[float], float, float, list[Word]]]:
    frames = _frames(page)
    if not frames:
        return []
    chosen = sorted(frames, key=lambda f: f[0]) if every else [max(frames, key=lambda f: f[1] - f[0])]
    result = []
    for frame in chosen:
        x0, x1, top, _, edges = frame
        bottom = _header_bottom(page, frame)
        words = [w for w in page.words if x0 < (w.x0 + w.x1) / 2 < x1 and top < (w.y0 + w.y1) / 2 < bottom]
        result.append((edges, top, bottom, words))
    return result


def agreed_headers(pages: list[Page], every: bool = False, on_bottom: bool = False) -> list[Page]:
    replaced = {i: list(p.words) for i, p in enumerate(pages)}
    framed = [_header(p, every) for p in pages]
    for place in range(max((len(f) for f in framed), default=0)):
        headers = [f[place] if place < len(f) else None for f in framed]
        groups: dict[tuple, list[int]] = {}
        for index, header in enumerate(headers):
            if header:
                widths = (len(framed[index]), tuple(round((b - a) / 3) for a, b in zip(header[0], header[0][1:])))
                groups.setdefault(widths, []).append(index)
        for members in groups.values():
            if len(members) < 2:
                continue
            columns = len(headers[members[0]][0]) - 1
            chosen: list[tuple[int, int]] = []
            for band in range(columns):
                readings = {}
                for index in members:
                    edges, _, _, words = headers[index]
                    inside = sorted((w for w in words if edges[band] < (w.x0 + w.x1) / 2 < edges[band + 1]),
                                    key=lambda w: (round(w.y0 / 4), w.x0))
                    readings[index] = normalize(''.join(w.text for w in inside))
                counts = Counter(readings.values())
                best = max(counts, key=lambda text: (counts[text], len(text)))
                chosen.append((band, next(i for i in members if readings[i] == best)))
            for index in members:
                edges, top, bottom, words = headers[index]
                header_ids = {id(w) for w in words}
                moved = []
                for band, source in chosen:
                    source_edges, source_top, source_bottom, source_words = headers[source]
                    dx = edges[band] - source_edges[band]
                    dy = bottom - source_bottom if on_bottom else top - source_top
                    moved += [Word(w.text, w.x0 + dx, w.y0 + dy, w.x1 + dx, w.y1 + dy) for w in source_words
                              if source_edges[band] < (w.x0 + w.x1) / 2 < source_edges[band + 1]]
                replaced[index] = [w for w in replaced[index] if id(w) not in header_ids] + moved
    return [Page(p.number, p.width, p.height, replaced[i], p.rules) for i, p in enumerate(pages)]


def read_headers(observed: list[Page], readings: list[dict] | None) -> list[Page]:
    words = {p.number: list(p.words) for p in observed}
    for reading in readings or ():
        x0, y0, x1, y1 = reading['box']
        for number in reading['pages']:
            if number not in words:
                raise ValueError(f'A header reading needs a scoped page: {reading["id"]}')
            inside = [w for w in words[number] if x0 <= (w.x0 + w.x1) / 2 <= x1 and y0 <= (w.y0 + w.y1) / 2 <= y1]
            if any(GROUPED.search(w.text.replace(' ', '')) for w in inside):
                raise ValueError(f'A header reading covers a read amount: {reading["id"]}')
            words[number] = [w for w in words[number] if not any(w is i for i in inside)] + [Word(reading['text'], x0, y0, x1, y1)]
    return [Page(p.number, p.width, p.height, words[p.number], p.rules) for p in observed]


@cache
def variant_chars() -> dict[str, str]:
    return load_variant_chars()


def declared_forms(name: str) -> list[str]:
    variant_free = correct_variant_chars(name, variant_chars())[0]
    return [name] if variant_free == name else [name, variant_free]


def apply_variant_chars(observation: dict) -> tuple[dict, list[str]]:
    result = json.loads(json.dumps(observation))
    hits: dict[tuple[str, str], list[str]] = {}
    for page in result['pages']:
        if page.get('engine') != 'paddle':
            continue
        for region in page['regions']:
            for o in region['observations']:
                text, found = correct_variant_chars(o['raw_text'], variant_chars())
                if found:
                    o['raw_text'] = text
                    for pair in found:
                        hits.setdefault(pair, []).append(o['id'])
    return result, [f'{a}→{b} {len(ids)} 件（{"・".join(ids)}）' for (a, b), ids in sorted(hits.items())]


def _subsequence(short: str, long: str) -> bool:
    characters = iter(long)
    return all(c in characters for c in short)


def apply_name_corrections(observation: dict, rules: list[dict] | None) -> dict:
    if not rules:
        return observation
    found = {(p['page_number'], o['id']) for p in observation['pages'] for r in p['regions'] for o in r['observations']}
    result = json.loads(json.dumps(observation))
    for rule in rules:
        if (rule['page'], rule['observation_id']) not in found:
            raise ValueError(f'A name correction matches no observation: {rule["id"]}')
        observed, corrected = rule['observed_name'], rule['corrected_name']
        digits = lambda t: [c for c in t if c.isdigit()]
        inserted = len(observed) < len(corrected) and _subsequence(observed, corrected)
        removed = len(corrected) < len(observed) and _subsequence(corrected, observed)
        if digits(observed) != digits(corrected) or (len(observed) != len(corrected) and not inserted and not removed):
            raise ValueError(f'A name correction replaces characters of a name: {rule["id"]}')
        hit = 0
        for p in result['pages']:
            for r in p['regions']:
                for o in r['observations']:
                    if p['page_number'] != rule['page'] or rule['observation_id'] not in (o['id'], o.get('parent_id')):
                        continue
                    printed = next((form for form in declared_forms(observed) if form in o['raw_text']), None)
                    if printed is None:
                        continue
                    lost = corrected[:len(corrected) - len(observed)] if inserted and corrected.endswith(printed) else ''
                    if lost and o['raw_text'].startswith(printed) and o.get('bbox_pdf_pt') \
                            and (widened := document_quirk('lost_name_characters')) is not None:
                        o['bbox_pdf_pt'] = widened.module.box(o['bbox_pdf_pt'], lost)
                    o['raw_text'] = o['raw_text'].replace(printed, corrected)
                    hit += 1
        if not hit:
            raise ValueError(f'The declared misread is not in the observation: {rule["id"]}')
    return result


def pages(observation: dict, pdf: Path, corrections: AmountDictionary | None = None,
          columns: dict | None = None, rules: dict | None = None, *, spread: dict | None = None,
          header: dict | None = None, code_corrections: list[dict] | None = None,
          header_readings: list[dict] | None = None, rule_dark: int = pdf_rules.DARK, rule_hook=None,
          keep_marks: bool = False, row_gaps: bool = False, short_columns: bool = False,
          skewed: bool = False, row_columns: bool = False, skewed_columns: bool = False,
          spread_rows: bool = False, line_pieces: bool = False, dark_pages: dict | None = None) -> list[Page]:
    every = bool((header or {}).get('agree_all_frames'))
    on_bottom = bool((header or {}).get('agree_on_bottom'))

    def agreed(found):
        if (header or {}).get('unagreed'):
            return read_headers(found, header_readings)
        return agreed_headers(read_headers(found, header_readings), every, on_bottom)

    @cache
    def detected(number):
        dark = int((dark_pages or {}).get(str(number), rule_dark))
        found = (rules or {}).get(number) or (
            vector.module.detected(pdf, number) if (vector := document_quirk('vector_rules')) is not None
            else pdf_rules.detect(pdf, number, dark=dark, skewed=skewed,
                                  skewed_columns=skewed_columns, spread_rows=spread_rows))
        if (edges := document_quirk('page_edge_rules')) is not None:
            found = edges.module.dropped(found, *([edges.value] if edges.value is not True else []))
        if (dotted := document_quirk('dotted_column_rules')) is not None:
            found = dotted.module.added(pdf, found, dark)
        found = short_rows(pdf, found, dark,
                           bool((header or {}).get('staircase')) or short_columns, row_columns)
        return rule_hook(found) if rule_hook else found

    code_rules, shrunk = [], []
    if code_corrections:
        from ingestion.generic.tree import groups
        plain = agreed([page(p, pdf, detected=detected(p['page_number'])) for p in observation['pages']])
        subjects = [b for l in _layout(plain, columns, spread=spread, header=header)
                    for g in groups(l, (header or {}).get('_subject_pattern', 'bands'))
                    for b in g.bands if g.subject or b.kind == 'label']
        readings = {(p['page_number'], o['id']): o for p in observation['pages']
                    for region in p['regions'] for o in region['observations']}
        for rule in code_corrections:
            item = readings.get((rule['page'], rule['observation_id']))
            if item is None or item['raw_text'] != rule['observed_code']:
                raise ValueError(f'Declared observed code differs from the observation: {rule["id"]}')
            if item['kind'] != 'word' or not all(re.fullmatch(r'[0-9０-９]+', rule[key])
                    for key in ('observed_code', 'corrected_code')):
                raise ValueError(f'A code correction requires a numeric word: {rule["id"]}')
            box = item['bbox_pdf_pt']
            bands = [b for b in subjects if b.page == rule['page']]
            cuts = sorted({x - b.offset for b in bands for x in (b.x0, b.x1)})
            pieces = _split(Word(item['raw_text'], *box), cuts) if box else []
            if not pieces or not all(any(b.x0 - b.offset <= (w.x0 + w.x1) / 2 <= b.x1 - b.offset
                    and b.body_top <= (w.y0 + w.y1) / 2 <= b.body_bottom for b in bands) for w in pieces):
                raise ValueError(f'A code correction needs a subject or breakdown label column: {rule["id"]}')
            code_rules.append(AmountRule(rule['id'], rule['page'], rule['observation_id'],
                                         rule['observed_code'], rule['corrected_code'], rule['reason']))
            if len(rule['corrected_code']) < len(rule['observed_code']):
                shrunk.append(rule)
    if corrections:
        from ingestion.generic.layout import page_bands
        plain = agreed([page(p, pdf, detected=detected(p['page_number'])) for p in observation['pages']])
        units = unit_glyphs(plain, columns, spread=spread, header=header)
        bands = {p.number: page_bands(p, spread, header)[0] for p in plain}
        boxes = {(p['page_number'], o['id']): o['bbox_pdf_pt'] for p in observation['pages']
                 for region in p['regions'] for o in region['observations']}
        for rule in corrections.rules:
            if normalize(rule.observed_amount) == '円':
                raise ValueError(f'A unit is not an amount correction: {rule.id}')
            box = boxes.get((rule.page, rule.observation_id))
            if box and any(p == rule.page and all(abs(a - b) < 1 for a, b in zip(box, bounds)) for p, bounds in units):
                raise ValueError(f'A unit glyph is not an amount correction: {rule.id}')
            if not any(c.isdigit() for c in rule.observed_amount) and (not box or not any(
                                  (columns or {}).get('／'.join(header_path(b.header)), {}).get('kind') == 'amount'
                                  and b.x0 <= (box[0] + box[2]) / 2 <= b.x1
                                  and b.body_top <= (box[1] + box[3]) / 2 <= b.body_bottom
                                  for b in bands.get(rule.page, []))):
                raise ValueError(f'Digitless correction needs a declared amount column: {rule.id}')
    if shrunk:
        observation = json.loads(json.dumps(observation))
        for rule in shrunk:
            for p in observation['pages']:
                for region in p['regions']:
                    for o in region['observations']:
                        if p['page_number'] == rule['page'] and o.get('bbox_pdf_pt') and o['raw_text'] == rule['observed_code'] \
                                and rule['observation_id'] in (o['id'], o.get('parent_id')):
                            x0, y0, x1, y1 = o['bbox_pdf_pt']
                            o['bbox_pdf_pt'] = [x0, y0, x0 + (x1 - x0) * len(rule['corrected_code']) / len(rule['observed_code']), y1]
    if code_rules:
        corrections = amount_dictionary([r.__dict__ for r in [*(corrections.rules if corrections else ()), *code_rules]])
    used = set()
    found = [page(p, pdf, corrections, used, detected(p['page_number']), keep_marks, row_gaps, line_pieces) for p in observation['pages']]
    unused = {r.id for r in corrections.rules} - used if corrections else set()
    if unused:
        raise ValueError(f'Amount corrections matched no observation: {sorted(unused)}')
    found = agreed(found)
    units = unit_glyphs(found, columns, spread=spread, header=header)
    return [Page(p.number, p.width, p.height,
                 [Word('円', w.x0, w.y0, w.x1, w.y1) if w.text == '门' and (p.number, (w.x0, w.y0, w.x1, w.y1)) in units else w
                  for w in p.words], p.rules) for p in found]


def unit_glyphs(observed: list[Page], columns: dict | None = None, *, spread: dict | None = None,
                header: dict | None = None) -> set[tuple]:
    return logical_units(_layout(observed, columns, spread=spread, header=header))


def logical_units(logicals_: list) -> set[tuple]:
    from ingestion.generic.tree import subject_header
    found = set()
    for logical in logicals_:
        names = [g.y0 for b in logical.bands if b.header and subject_header(b.header)
                 for g in b.words if re.search(r'[\u3040-\u30ff\u3400-\u9fff]', g.text)]
        if not names:
            continue
        first = min(names)
        glyphs = [g for b in logical.bands for g in b.words]
        for page_number in logical.pages:
            yen = [g for b in logical.bands for g in b.words if g.page == page_number and g.text == '円'
                   and (g.y0 + g.y1) / 2 < first and (g.y0 + g.y1) / 2 <= b.body_top + g.y1 - g.y0]
            for glyph in [g for g in glyphs if g.page == page_number and len(g.text) == 1]:
                cy = (glyph.y0 + glyph.y1) / 2
                if cy < first and sum(abs(cy - (g.y0 + g.y1) / 2) <= 2 for g in yen) >= 3:
                    found.add((page_number, glyph.original))
    return found


def logicals(observation: dict, pdf: Path, corrections: AmountDictionary | None = None,
             columns: dict | None = None, *, recover: bool = False, recovered: list | None = None,
             spread: dict | None = None, header: dict | None = None, code_corrections: list[dict] | None = None,
             rule_dark: int = pdf_rules.DARK) -> list:
    observed = pages(observation, pdf, corrections, columns, spread=spread, header=header,
                     code_corrections=code_corrections, rule_dark=rule_dark)
    if recover:
        observed, fills = recover_codes(observed, pdf, columns, spread=spread, header=header)
        if recovered is not None:
            recovered.extend(fills)
    return _layout(observed, columns, spread=spread, header=header)


def code_holes(logical_pages_: list, pattern: str = 'bands') -> list[dict]:
    from ingestion.generic.layout import lines, text
    from ingestion.generic.tree import _cell, _split_code, groups, subject_items
    holes = []
    for logical in logical_pages_:
        for group in groups(logical, pattern):
            if not group.subject:
                continue
            items = subject_items(group)
            for level, band in enumerate(group.bands):
                members = [i for i in items if i.level == level and i.lines]
                for index, item in enumerate(members[:-1]):
                    following = members[index + 1]
                    if (item.code or len(item.name) < 2 or not re.match(r'[\u3040-\u30ff\u3400-\u9fff]', item.name)
                            or not following.code or not following.code.isdigit()):
                        continue
                    if _cell(band, item.anchor) == _cell(band, following.anchor):
                        continue
                    previous = members[index - 1] if index else None
                    next_code = int(following.code)
                    if previous and previous.code and previous.code.isdigit() and next_code == int(previous.code) + 2:
                        expected = next_code - 1
                    elif next_code == 2 and (previous is None or (previous.code and previous.code != '1')):
                        expected = 1
                    else:
                        continue
                    glyph = following.lines[0][0]
                    x = glyph.x0 - glyph.offset
                    height = item.y1 - item.y0
                    holes.append({'page': item.page, 'expected': expected, 'name': item.name,
                                  'box': (x - 2, item.y0 - 1, x + height, item.y1 + 1), 'height': height})
                events = [(line, _split_code(normalize(text(line)))[0]) for line in lines(band.words)]
                known = [(line, int(code)) for line, code in events if code and code.isdigit()]
                for position, (line, code) in enumerate(known):
                    if code != 2 or position and known[position - 1][1] == 1:
                        continue
                    span = _cell(band, (line[0].y0 + line[0].y1) / 2)
                    boundaries = sorted({band.body_top, *band.rows, band.body_bottom})
                    prior = [y for y in boundaries if y < span[0] - .5]
                    if not prior:
                        continue
                    upper, lower = prior[-1], span[0]
                    if any(upper <= (g.y0 + g.y1) / 2 < lower and re.search(r'[0-9]', g.text) for g in band.words):
                        continue
                    names = [g for other in group.bands[level:] for g in other.words
                             if upper <= (g.y0 + g.y1) / 2 < lower and re.search(r'[\u3040-\u30ff\u3400-\u9fff]', g.text)]
                    if not names:
                        continue
                    hint = min(names, key=lambda g: (g.y0, g.x0))
                    height, x = hint.y1 - hint.y0, line[0].x0 - line[0].offset
                    holes.append({'page': hint.page, 'expected': 1, 'name': hint.text,
                                  'box': (x - 2, hint.y0 - 1, x + height, hint.y1 + 1), 'height': height})
    return list({(h['page'], tuple(round(v, 1) for v in h['box'])): h for h in holes}.values())


def drop_readings(observation: dict, rules: list[dict] | None) -> dict:
    if not rules:
        return observation
    drop = {(r['page'], r['observation_id']): r for r in rules}
    found = set()
    pages_ = []
    for p in observation['pages']:
        regions = []
        for region in p['regions']:
            kept = []
            restored, plain = False, False
            for o in region['observations']:
                rule = drop.get((p['page_number'], o['id']))
                if rule is not None:
                    if o['raw_text'] != rule['observed']:
                        raise ValueError(f'A dropped reading differs from the observation: {rule["id"]}')
                    found.add((p['page_number'], o['id']))
                    restored = restored or bool(rule.get('restores'))
                    plain = plain or not rule.get('restores')
                    continue
                if (p['page_number'], o.get('parent_id')) in drop:
                    continue
                kept.append(o)
            if restored:
                if kept or plain:
                    raise ValueError(f'A restoring dropped reading shares its region with other readings: p{p["page_number"]} {region.get("id")}')
                region = {**region, 'supersedes': []}
            regions.append({**region, 'observations': kept})
        pages_.append({**p, 'regions': regions})
    if missing := sorted(r['id'] for key, r in drop.items() if key not in found):
        raise ValueError(f'Dropped readings matched no observation: {missing}')
    return {**observation, 'pages': pages_}


def add_code_readings(observed: list[Page], readings: list[dict] | None, key: str = 'code',
                      printed: str = r'[0-9]+') -> list[Page]:
    words = {p.number: list(p.words) for p in observed}
    for reading in readings or ():
        x0, y0, x1, y1 = reading['box']
        if reading['page'] not in words or not re.fullmatch(printed, reading[key]):
            raise ValueError(f'A {key} reading needs a scoped page and a printed value of its form: {reading["id"]}')
        if any(re.search(r'[0-9]', w.text) and w.x0 < x1 and x0 < w.x1 and w.y0 < y1 and y0 < w.y1
               for w in words[reading['page']]):
            raise ValueError(f'A {key} reading overlaps a read digit: {reading["id"]} {reading["box"]}')
        words[reading['page']].append(Word(reading[key], x0, y0, x1, y1))
        if reading.get('name'):
            n0, m0, n1, m1 = reading['name_box']
            if any(w.x0 < n1 and n0 < w.x1 and w.y0 < m1 and m0 < w.y1 for w in words[reading['page']]):
                raise ValueError(f'A name reading overlaps a reading: {reading["id"]}')
            words[reading['page']].append(Word(reading['name'], n0, m0, n1, m1))
    return [Page(p.number, p.width, p.height, words[p.number], p.rules) for p in observed]


def add_name_readings(observed: list[Page], readings: list[dict] | None) -> list[Page]:
    words = {p.number: list(p.words) for p in observed}
    for reading in readings or ():
        x0, y0, x1, y1 = reading['box']
        if reading['page'] not in words:
            raise ValueError(f'A name reading needs a scoped page: {reading["id"]}')
        if any(w.x0 < x1 and x0 < w.x1 and w.y0 < y1 and y0 < w.y1 for w in words[reading['page']]):
            raise ValueError(f'A name reading overlaps a reading: {reading["id"]} {reading["box"]}')
        words[reading['page']].append(Word(reading['name'], x0, y0, x1, y1))
    return [Page(p.number, p.width, p.height, words[p.number], p.rules) for p in observed]


def drop_bands(observed: list[Page], bands: list[dict] | None) -> list[Page]:
    words = {p.number: list(p.words) for p in observed}
    for band in bands or ():
        top, bottom = band['y_range']
        if band['page'] not in words or not top < bottom:
            raise ValueError(f'A dropped band needs a scoped page and a band of rows: {band["id"]}')
        kept = [w for w in words[band['page']] if not top <= (w.y0 + w.y1) / 2 < bottom]
        if len(kept) == len(words[band['page']]):
            raise ValueError(f'A dropped band holds no reading: {band["id"]} {band["y_range"]}')
        words[band['page']] = kept
    return [Page(p.number, p.width, p.height, words[p.number], p.rules) for p in observed]


ORDINAL_GAP = 9.0


def join_ordinals(observed: list[Page]) -> list[Page]:
    pages = []
    for page in observed:
        words = list(page.words)
        middle = lambda w: (w.y0 + w.y1) / 2
        for index, word in enumerate(words):
            if word is None or not re.fullmatch(r'[0-9]{1,3}', word.text):
                continue
            line = sorted((w for w in words if w is not None and w is not word and abs(middle(w) - middle(word)) < 3
                           and w.x1 <= word.x0 + 0.5), key=lambda w: w.x1)
            if not line or word.x0 - line[-1].x1 > ORDINAL_GAP:
                continue
            before = line[-1]
            text = before.text if len(line) < 2 or before.x0 - line[-2].x1 > ORDINAL_GAP else line[-2].text + before.text
            if normalize(text) == 'の' and len(line) == 1:
                upper = [w for w in words if w is not None and 6 < middle(word) - middle(w) < 14
                         and w.x0 < word.x0 + 120 and w.x1 > before.x0]
                text = max(upper, key=lambda w: w.x1).text + text if upper else text
            if not normalize(text).endswith(('その', '第', '(')):
                continue
            joined = Word(before.text + word.text, before.x0, min(before.y0, word.y0), word.x1, max(before.y1, word.y1))
            words[words.index(before)] = joined
            words[index] = None
        if (wrapped := document_quirk('wrapped_years')) is not None:
            words = wrapped.module.join(words, middle)
        for index, word in enumerate(words):
            found = word is not None and re.fullmatch(r'([0-9]{1,2})\s*([^0-9\s].*)', word.text)
            alone = word is not None and re.fullmatch(r'[0-9]{1,2}', word.text) and any(
                w is not None and abs(middle(w) - middle(word)) < 3 and 0 <= w.x0 - word.x1 <= ORDINAL_GAP
                and not re.match(r'[0-9△▲]', w.text) for w in words)
            if not found and not alone:
                continue
            if any(w is not None and w is not word and abs(middle(w) - middle(word)) < 3 and w.x1 <= word.x0 + 0.5
                   for w in words):
                continue
            above = [w for w in words if w is not None and 6 < middle(word) - middle(w) < 14
                     and w.x0 < word.x0 + 120 and w.x1 > word.x0]
            if not above or not normalize((last := max(above, key=lambda w: w.x1)).text).endswith(('その', '第', '(')):
                continue
            if not found:
                words[words.index(last)] = Word(last.text + word.text, last.x0, last.y0, last.x1, last.y1)
                words[index] = None
                continue
            width = (word.x1 - word.x0) / len(word.text)
            cut = word.x0 + width * (len(word.text) - len(found.group(2)))
            words[words.index(last)] = Word(last.text + found.group(1), last.x0, last.y0, last.x1 + width * len(found.group(1)), last.y1)
            words[index] = Word(found.group(2), cut, word.y0, word.x1, word.y1)
        pages.append(Page(page.number, page.width, page.height, [w for w in words if w is not None], page.rules))
    return pages


SECTION_TITLES = {'収入': 'revenue', '支出': 'expenditure'}
SECTION_TITLE_REACH = 60.0


def direction_sections(printed: list[Page], direction: str | None) -> tuple[list[Page], list[int], set[int]]:
    if direction is None:
        return printed, [], set()
    def titles_of(page: Page) -> list[tuple[float, str]]:
        lines: list[list[Word]] = []
        for word in sorted((w for w in page.words if w.x0 < page.width * .2), key=lambda w: (w.y0, w.x0)):
            if lines and abs(lines[-1][0].y0 - word.y0) <= 2:
                lines[-1].append(word)
            else:
                lines.append([word])
        tops = [r.y0 for r in page.rules if not r.vertical]
        return sorted(((line[0].y0 + line[0].y1) / 2, SECTION_TITLES[key]) for line in lines
                      if (key := normalize(''.join(w.text for w in sorted(line, key=lambda w: w.x0)))) in SECTION_TITLES
                      and any(line[0].y1 - 2 <= y <= line[0].y1 + SECTION_TITLE_REACH for y in tops))

    titled = {page.number: titles_of(page) for page in printed}
    if not any(titled.values()):
        return printed, [], set()
    kept, skipped, current = [], [], None
    for page in sorted(printed, key=lambda p: p.number):
        found = titled[page.number]
        starts = [centre - 8 for centre, _ in found]
        spans = [(float('-inf'), starts[0] if found else float('inf'), current)]
        spans += [(start, starts[i + 1] if i + 1 < len(starts) else float('inf'), kind)
                  for i, (start, (_, kind)) in enumerate(zip(starts, found))]
        if found:
            current = found[-1][1]
        wanted = [(top, bottom) for top, bottom, kind in spans if kind in (None, direction)]
        if not wanted:
            skipped.append(page.number)
            continue
        inside = lambda y: any(top <= y < bottom for top, bottom in wanted)
        rules = []
        for rule in page.rules:
            if rule.vertical:
                low, high = sorted((rule.y0, rule.y1))
                rules += [Rule(rule.x0, max(low, top), rule.x1, min(high, bottom)) for top, bottom in wanted
                          if min(high, bottom) - max(low, top) > 1]
            elif inside(rule.y0):
                rules.append(rule)
        kept.append(Page(page.number, page.width, page.height, [w for w in page.words if inside((w.y0 + w.y1) / 2)], rules))
    return kept, skipped, {number for number, found in titled.items() if found}


def read_units(observed: list[Page], readings: list[dict] | None) -> list[Page]:
    words = {p.number: list(p.words) for p in observed}
    for reading in readings or ():
        x0, y0, x1, y1 = reading['box']
        found = [i for i, w in enumerate(words.get(reading['page'], ())) if w.text == reading['observed']
                 and x0 <= (w.x0 + w.x1) / 2 <= x1 and y0 <= (w.y0 + w.y1) / 2 <= y1]
        if len(reading['observed']) != 1 or any(c.isdigit() for c in reading['observed']) or len(found) != 1:
            raise ValueError(f'A unit reading needs one non-digit glyph in its box: {reading["id"]}')
        w = words[reading['page']][found[0]]
        words[reading['page']][found[0]] = Word('円', w.x0, w.y0, w.x1, w.y1)
    return [Page(p.number, p.width, p.height, words[p.number], p.rules) for p in observed]


def recover_codes(observed: list[Page], pdf: Path, columns: dict | None = None,
                  *, spread: dict | None = None, header: dict | None = None) -> tuple[list[Page], list[dict]]:
    from ingestion.lib.ocr_ink import missed_ink
    holes = [h for h in code_holes(_layout(observed, columns, spread=spread, header=header),
                                    (header or {}).get('_subject_pattern', 'bands')) if h['expected'] == 1]
    images, filled, words = {}, [], {p.number: list(p.words) for p in observed}
    last_hole = {h['page']: index for index, h in enumerate(holes)}
    for index, hole in enumerate(holes):
        if index and last_hole[holes[index - 1]['page']] == index - 1:
            del images[holes[index - 1]['page']], image
        number = hole['page']
        if number not in images:
            images[number] = pdf_rules.render(pdf, number)
        image = images[number]
        page_ = next(p for p in observed if p.number == number)
        scale = page_.width / image.shape[1]
        x0, y0, x1, y1 = hole['box']
        left, top = max(0, int(x0 / scale)), max(0, int(y0 / scale))
        right, bottom = min(image.shape[1], int(x1 / scale) + 1), min(image.shape[0], int(y1 / scale) + 1)
        crop = image[top:bottom, left:right] < pdf_rules.DARK
        marks = missed_ink(crop, scale, [])
        thin = [m for m in marks if m[2] - m[0] <= .28 * (m[3] - m[1])
                and .6 * hole['height'] <= m[3] - m[1] <= 1.3 * hole['height']
                and m[0] > scale and m[2] < crop.shape[1] * scale - scale]
        if len(thin) != 1:
            continue
        m = thin[0]
        if any(other != m and other[0] - m[2] < .3 * hole['height'] for other in marks):
            continue
        box = (m[0] + left * scale, m[1] + top * scale, m[2] + left * scale, m[3] + top * scale)
        if any(r.x0 == r.x1 and r.y0 <= box[1] and r.y1 >= box[3]
               and abs(r.x0 - (box[0] + box[2]) / 2) <= max(1.0, box[2] - box[0]) for r in page_.rules):
            continue
        if any(re.search(r'[0-9]', w.text) and w.x0 - .5 <= box[0] <= w.x1 + .5
               and w.y0 - .5 <= (box[1] + box[3]) / 2 <= w.y1 + .5 for w in words[number]):
            continue
        words[number].append(Word('1', *box))
        filled.append({**hole, 'box': box, 'kind': 'recovered subject code'})
    return [Page(p.number, p.width, p.height, words[p.number], p.rules) for p in observed], filled


def amount_dictionary(rules: list[dict]) -> AmountDictionary | None:
    return (AmountDictionary(hashlib.sha256(json.dumps(rules, ensure_ascii=False, sort_keys=True).encode()).hexdigest(),
                             tuple(AmountRule(**r) for r in rules)) if rules else None)


def declared_unread(built, logicals_: list, columns: dict | None, observation: dict | None = None) -> None:
    from ingestion.generic.layout import is_amount
    units = logical_units(logicals_)
    for logical in logicals_:
        for band in logical.bands:
            if (columns or {}).get('／'.join(band.header), {}).get('kind') != 'amount':
                continue
            for glyph in band.words:
                if (len(glyph.text.strip()) == 1 and not any(c.isdigit() for c in glyph.text) and glyph.text not in ('円', '計')
                        and glyph.text.strip() not in SIGNS
                        and glyph.text not in DASHES
                        and not is_amount(glyph.text)
                        and (glyph.page, glyph.original) not in units):
                    built.unowned.append({'kind': 'unreadable declared amount cell', 'page': glyph.page,
                                          'text': glyph.text, 'box': glyph.original})
    for page_ in (observation or {}).get('pages', []):
        for box in page_.get('unread_ink', []):
            cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
            unit = any(p == page_['page_number'] and abs(cy - (b[1] + b[3]) / 2) <= 2
                       and b[0] - 3 <= cx <= b[2] + 3 for p, b in units)
            bracket = box[2] - box[0] <= 16 and any(
                b.lines and g.text.endswith((')', '）')) and box[1] - 3 <= (g.y0 + g.y1) / 2 <= box[3] + 3 and g.x0 - b.offset > box[2]
                for logical in logicals_ for b in logical.bands if b.page == page_['page_number'] for g in b.words)
            ink = document_quirk('rule_ink')
            ruled = ink is not None and ink.module.ruled(box, page_, logicals_)
            slash = document_quirk('slashed_cells')
            ruled = ruled or (slash is not None and slash.module.slashed(box, page_, logicals_))
            declined = any(b.page == page_['page_number'] and b.excluded and b.excluded.get('bbox')
                           and b.excluded['bbox'][0] <= cx <= b.excluded['bbox'][2]
                           and b.excluded['bbox'][1] <= cy <= b.excluded['bbox'][3]
                           for logical in logicals_ for b in logical.bands)
            within = lambda b: (b.page == page_['page_number'] and b.x0 - b.offset < cx < b.x1 - b.offset
                                and b.body_top < cy < b.body_bottom)
            undeclared = [b for logical in logicals_ for b in logical.bands if within(b) and b.kind is None and b.excluded]
            if not unit and not bracket and not ruled and not declined and any(b.kind == 'amount' and within(b) and not any(
                    b.body_top < o.body_top and o.body_bottom < b.body_bottom for o in undeclared)
                                for logical in logicals_ for b in logical.bands):
                built.unowned.append({'kind': 'unread ink in amount column', 'page': page_['page_number'], 'box': box})
        for box in page_.get('unread_seams', []):
            centre = (box[1] + box[3]) / 2
            if not any(b.page == page_['page_number'] and (b.top if b.top is not None else b.body_top) <= centre <= b.body_bottom
                       for logical in logicals_ for b in logical.bands):
                continue
            if any(b.page == page_['page_number'] and (b.excluded or b.ignored)
                   and b.x0 - b.offset - 2 <= box[0] and box[2] <= b.x1 - b.offset + 2
                   for logical in logicals_ for b in logical.bands):
                continue
            if not any(u.get('page') == page_['page_number'] and u.get('box') == box for u in built.unowned):
                built.unowned.append({'kind': 'unread strip seam', 'page': page_['page_number'], 'box': box})


def pinned(source: dict, selected_pages: list[int]) -> dict:
    observed = {}
    for item in source.get('ocr', []):
        observation = json.loads(gzip.decompress(Path(item['path']).read_bytes()))
        if observation['origin']['sha256'] != source['sha256']:
            raise ValueError(f'OCR input {item["id"]} reads another original')
        for p in observation['pages']:
            number = p['page_number']
            if number in observed:
                raise ValueError(f'Page {number} is read by more than one OCR input')
            observed[number] = {**p, 'engine': observation['request'].get('engine')}
    missing = set(selected_pages) - observed.keys()
    if missing:
        raise ValueError(f'No pinned OCR for pages {sorted(missing)}')
    return {'pages': [observed[p] for p in selected_pages]}


def read_pages(source: dict, options: dict, settings: dict | None, selected: list[int],
               rules: dict | None = None, rule_hook=None, keep_marks: bool = False) -> tuple[list[Page], dict, list[str]]:
    observation = drop_readings(pinned(source, selected), options.get('dropped_readings'))
    if (digits := document_quirk('stacked_digits')) is not None:
        observation = digits.module.split(observation)
    if (characters := document_quirk('stacked_characters')) is not None:
        observation = characters.module.split(observation)
    if (kana := document_quirk('kana_successors')) is not None:
        observation = kana.module.read(observation)
    columns = (settings or {}).get('columns')
    spread = (settings or {}).get('spread')
    header = (settings or {}).get('header')
    by_observation = [r for r in options.get('name_corrections', ()) if 'observation_id' in r]
    observation = apply_name_corrections(observation, by_observation)
    observation, variants = apply_variant_chars(observation)
    printed = pages(observation, Path(source['path']), amount_dictionary(options.get('amount_corrections', [])), columns, rules,
                    spread=spread, header=header, code_corrections=options.get('code_corrections'),
                    header_readings=options.get('header_readings'),
                    rule_dark=((settings or {}).get('rules') or {}).get('dark', pdf_rules.DARK), rule_hook=rule_hook,
                    keep_marks=keep_marks, row_gaps=bool(((settings or {}).get('rules') or {}).get('row_gaps')),
                    short_columns=bool(((settings or {}).get('rules') or {}).get('short_columns')),
                    skewed=bool(((settings or {}).get('rules') or {}).get('skewed')),
                    row_columns=bool(((settings or {}).get('rules') or {}).get('row_columns')),
                    skewed_columns=bool(((settings or {}).get('rules') or {}).get('skewed_columns')),
                    spread_rows=bool(((settings or {}).get('rules') or {}).get('spread_rows')),
                    line_pieces=bool(((settings or {}).get('rules') or {}).get('line_pieces')),
                    dark_pages=((settings or {}).get('rules') or {}).get('dark_pages'))
    if (specks := document_quirk('specks')) is not None:
        printed = specks.module.drop(printed)
    printed = add_code_readings(printed, options.get('code_readings'))
    printed = add_code_readings(printed, [{**r, 'box': box} for r in options.get('amount_readings', ()) for box in r['boxes']],
                                'amount', r'△?(0|[1-9][0-9]{0,2}(,[0-9]{3})*)|－')
    printed = add_name_readings(printed, options.get('name_readings'))
    if (marks := document_quirk('bracket_marks')) is not None:
        printed = marks.module.drop(printed)
    return read_units(printed, options.get('unit_readings')), read_ink(observation, options.get('amount_readings')), variants


def read_ink(observation: dict, readings: list[dict] | None) -> dict:
    boxes = [(r['page'], box) for r in readings or () for box in r['boxes']]
    if not boxes:
        return observation

    def inside(number: int, ink: list[float]) -> bool:
        return any(page == number and box[0] <= ink[0] and ink[2] <= box[2] and box[1] <= ink[1] and ink[3] <= box[3]
                   for page, box in boxes)
    pages_ = [{**page_, 'unread_ink': [ink for ink in page_['unread_ink'] if not inside(page_['page_number'], ink)]}
              if page_.get('unread_ink') else page_ for page_ in observation.get('pages', [])]
    return {**observation, 'pages': pages_}


def build_table(source: dict, options: dict, *, stop: bool = True, rules: dict | None = None):
    from ingestion.generic.workflow import effective_settings
    settings = effective_settings(source, options, text_pdf=False) if source.get('format') == 'pdf' else None
    skewed = bool(((settings or {}).get('rules') or {}).get('skewed'))
    token = layout.LINE_TOLERANCE.set(layout.SKEWED_LINE_TOLERANCE if skewed else layout.LINE_TOLERANCE.get())
    try:
        with building(options.get('workflow')):
            return _build_table(source, options, stop=stop, rules=rules)
    finally:
        layout.LINE_TOLERANCE.reset(token)


def _build_table(source: dict, options: dict, *, stop: bool = True, rules: dict | None = None):
    from ingestion.generic.runtime import page_titles
    from ingestion.generic.workflow import build_reading, effective_settings
    from ingestion.generic.convert import Table, canonical_headings, correct_names, correct_parents, excluded_regions, fine_sections, scope_pages, split_notes
    from ingestion.generic.repair import Report
    from ingestion.generic.units import check as check_units
    from ingestion.lib.node_tables import coverage_regions
    if source.get('format') != 'pdf' or not (
            source.get('pdf_type') == 'scan' or (source.get('pdf_type') == 'text' and source.get('ocr'))):
        raise ValueError('The scan builder requires a scan PDF')
    selected = scope_pages(source, options['account'], options.get('pages'))
    settings = effective_settings(source, options, text_pdf=False)
    columns = (settings or {}).get('columns')
    spread = (settings or {}).get('spread')
    header = (settings or {}).get('header')
    by_node = [r for r in options.get('name_corrections', ()) if 'observation_id' not in r]
    printed, observation, variants = read_pages(source, options, settings, selected, rules)
    printed = drop_bands(printed, options.get('dropped_bands'))
    printed = join_ordinals(printed)
    printed, other_sections, sectioned = direction_sections(printed, source.get('direction'))
    printed, recovered = recover_codes(printed, Path(source['path']), columns, spread=spread, header=header)
    report = Report()
    direction = source.get('direction')
    titles = page_titles([p for p in printed if p.number not in sectioned]) if direction else {}
    report.skipped_pages = [p for p, title in titles.items() if title not in (None, direction)] + other_sections
    observed = [p for p in printed if p.number not in report.skipped_pages]
    inner_quirk, explained_quirk = quirk(settings, 'inner_tables'), quirk(settings, 'explained_projects')
    inner = inner_quirk.value if inner_quirk is not None else None
    explained = explained_quirk.value if explained_quirk is not None else None
    inner_tables = inner_quirk.module if inner_quirk is not None else None
    explained_projects = explained_quirk.module if explained_quirk is not None else None
    continued = options.get('continued_rows')
    arranged, taken, items, levels = explained_projects.arrange(observed, explained, continued) if explained \
        else (observed, [], [], {})
    laid, blocks = inner_tables.cut(arranged, inner) if inner else (arranged, [])
    if (projects := quirk(settings, 'project_blocks')) is not None:
        laid = projects.module.join_subject(laid)
    logical = _layout(laid, columns, spread=spread, header=header)
    left_out = []
    if projects is not None:
        logical, left_out = projects.module.arrange(logical)
    kind = source['target']['document_kind']
    built, report.pattern = build_reading(logical, kind, layout=(settings or {}).get('breakdown'),
                                         codes_right=(settings or {}).get('codes') == 'right',
                                         workflow=options.get('workflow'))
    prose, figures = inner_tables.attach(built, blocks, inner) if inner else ([], [])
    if explained and continued is not None:
        subject = next(n['axis_header'] for n in built.nodes if n.get('level_header') in ('款', '項', '目'))
        problems = explained_projects.continue_rows(built, observed, continued, levels, subject, explained['rows_axis'],
                                                    explained, split=(source.get('direction') or 'expenditure') == 'expenditure')
        built.unowned.extend({'kind': 'continued rows', 'detail': p} for p in problems)
    elif continued is not None:
        from ingestion.generic.convert import continue_volume

        subject = next(n['axis_header'] for n in built.nodes if n.get('level_header') in ('款', '項', '目'))

        def placed_nodes() -> set:
            by_key = {n['node_key']: n for n in built.nodes}
            rooted: dict[str, bool] = {}

            def placed(n: dict) -> bool:
                if n['node_key'] not in rooted:
                    parent = by_key.get(n['parent_node_key'])
                    rooted[n['node_key']] = n['depth'] == 1 and n['axis_header'] == subject if parent is None else (
                        (parent['axis_header'] != n['axis_header'] or parent['depth'] == n['depth'] - 1)
                        and placed(parent))
                return rooted[n['node_key']]
            return {n['node_key'] for n in built.nodes if placed(n)}
        before = placed_nodes()
        built.notes.append({'kind': 'continued rows', 'text': continue_volume(built.nodes, continued)})
        mended = placed_nodes() - before
        placed = {(n['physical_page'], n['name_text']) for n in built.nodes if n['node_key'] in mended}
        built.unowned = [u for u in built.unowned if not (u['kind'] in ('no subject parent', 'subject depth gap')
                                                          and (u.get('page'), u.get('text')) in placed)]
    if explained:
        built.unowned.extend({'kind': 'explained item', 'detail': p} for p in explained_projects.attach(
            built, items, explained, declared=options.get('explained_names')))
        built.unowned.extend({'kind': 'explained note', 'detail': p} for p in explained_projects.notes(built, taken))
        if (source.get('direction') or 'expenditure') == 'expenditure':
            built.unowned.extend({'kind': 'explained department', 'detail': p}
                                 for p in explained_projects.departments(built, levels, explained['rows_axis']))
        for node in built.nodes:
            node.pop('continued', None)
    declared_unread(built, logical, columns, observation)
    built.unowned = [u for u in built.unowned if not (u['kind'] == 'unread ink in amount column'
                                                      and inner_tables is not None and inner_tables.in_prose(blocks, u['page'], u['box'], 'excluded' in inner))]
    declared = [(r['page'], box) for r in options.get('amount_readings', ()) for box in r['boxes']]
    declared += [(r['page'], r['box']) for r in options.get('code_readings', ())]
    built.unowned = [u for u in built.unowned if not (
        u['kind'] in ('unread ink in amount column', 'unread strip seam')
        and any(page == u['page'] and box[0] <= (u['box'][0] + u['box'][2]) / 2 <= box[2]
                and box[1] <= (u['box'][1] + u['box'][3]) / 2 <= box[3] for page, box in declared))]
    pieces_ = [(r['page'], r['box']) for r in options.get('rule_pieces', ())]
    for page, box in pieces_:
        if not any(u['kind'] == 'unread ink in amount column' and u['page'] == page and u['box'] == box
                   for u in built.unowned):
            raise ValueError(f'rule_pieces: no unread ink at p{page} {box}')
    built.unowned = [u for u in built.unowned if not (
        u['kind'] == 'unread ink in amount column' and (u['page'], u['box']) in pieces_)]
    headings = [(page, r['box']) for r in options.get('header_readings', ()) for page in r['pages']]
    built.unowned = [u for u in built.unowned if not (
        u['kind'] in ('unread strip seam', 'unread ink in amount column')
        and any(page == u['page'] and box[0] <= (u['box'][0] + u['box'][2]) / 2 <= box[2]
                and box[1] <= (u['box'][1] + u['box'][3]) / 2 <= box[3] for page, box in headings))]
    built.notes.extend(recovered)
    report.unit = check_units(built, kind, options['account'], bool(options.get('partial')),
                              direction=source.get('direction') or 'expenditure',
                              rounded=document_quirk('rounded_items'))
    if report.unit['stopped'] and stop:
        raise ValueError(f'Unit check failed: {report.unit}')
    kept, notes, amounts, unresolved, codes = split_notes(built)
    if (vowels := document_quirk('katakana_misreads')) is not None:
        built.notes.extend({'kind': 'katakana misread', 'text': text}
                           for text in vowels.module.correct([*built.nodes, *notes]))
    built.notes.extend({'kind': 'name correction', 'text': text} for text in correct_names([*built.nodes, *notes], by_node))
    built.notes.extend({'kind': 'variant characters', 'text': text} for text in variants)
    built.notes.extend({'kind': 'parent correction', 'text': text}
                       for text in correct_parents(built.nodes, options.get('parent_corrections')))
    nodes = [*built.nodes, *notes]
    amounts, headings = canonical_headings([*kept, *amounts], nodes, kind, header)
    fine_sections(nodes)
    excluded = excluded_regions(built, logical, codes, observed)
    for why in dict.fromkeys((k, r) for _, k, r in left_out):
        excluded += coverage_regions([(g.page, g.original, g.text) for g, *rest in left_out
                                      if tuple(rest) == why and re.search(r'[0-9０-９]', g.text)], kind=why[0], reason=why[1])
    prose_exclusion = (inner or {}).get('excluded') or {'kind': '本文', 'reason': '科目の下の説明（事業説明・残額説明）の文の中の数字。金額の欄ではない。'}
    excluded += coverage_regions([(page, (w.x0, w.y0, w.x1, w.y1), w.text) for page, w in prose
                                  if re.search(r'[0-9０-９]', w.text)], kind=prose_exclusion['kind'], reason=prose_exclusion['reason'])
    excluded += coverage_regions([(page, (w.x0, w.y0, w.x1, w.y1), w.text) for page, w in figures
                                  if re.search(r'[0-9０-９]', w.text)], kind='数量表',
                                 reason='事務事業の表の名前の欄に罫で囲んだ実績の表（件数・費用額・被保険者数など）。事業の予算現額・決算額ではない。')
    excluded += coverage_regions([(m.page, (m.word.x0, m.word.y0, m.word.x1, m.word.y1), m.word.text) for m in taken
                                  if m.kind == 'code copy' and re.search(r'[0-9０-９]', m.word.text)], kind='本文',
                                 reason='決算額の欄の左に印字した、その行の番号の写し（1・(2)）。金額ではない。')
    excluded += coverage_regions([(m.page, (m.word.x0, m.word.y0, m.word.x1, m.word.y1), m.word.text) for m in taken
                                  if m.kind == 'misread code'], kind='本文',
                                 reason='決算説明の項目の記号「イ」を OCR が「1」と読んだもの。金額ではなく、項目の記号イとして読んだ。')
    excluded += coverage_regions([(m.page, (m.word.x0, m.word.y0, m.word.x1, m.word.y1), m.word.text) for m in taken
                                  if m.kind == 'explanation' and re.search(r'[0-9０-９]', m.word.text)], kind='本文',
                                 reason='見開きの右頁（決算説明）の数字。説明の文の件数・金額・主な不用額説明と、翌年度繰越額・不用額・執行率の欄。'
                                        '項目の名前だけを左頁の項目に付け、不用額・翌年度繰越額は左頁に印字した同じ額を注記にした。')
    return Table(nodes, amounts, unresolved, excluded, built, report, observed, logical, headings)


def near_code(first: str | None, second: str | None) -> bool:
    if second is None or first is None:
        return True
    if first == second or (first.isdigit() and second.isdigit() and int(first) == int(second)):
        return True
    a, b = sorted((first.lstrip('0') or '0', second.lstrip('0') or '0'), key=len)
    return len(b) - len(a) == 1 and (b.startswith(a) or b.endswith(a))


def misread_repeat(previous_code: str | None, previous_name: str, code: str | None, name: str) -> bool:
    from ingestion.generic.layout import normalize
    from ingestion.generic.tree import same_heading
    if len(normalize(name or '')) < 2:
        return near_code(previous_code, code)
    return near_code(previous_code, code) and len(normalize(name)) >= 3 and same_heading(previous_name, name)


def dense_limit(values: list[float]) -> float:
    values = sorted(values)
    enough = max(3, len(values) // 200)
    reached = [v for i, v in enumerate(values) if i + 1 >= enough and v - values[i + 1 - enough] <= 3]
    return reached[-1] if reached else values[-1]


def line_reach(money: list, line: list) -> float:
    return .6 * max(g.y1 - g.y0 for g in [*money, *line])


def total_row(label: str) -> bool:
    from ingestion.generic.tree import TOTAL
    return TOTAL.fullmatch(label) is not None
