from __future__ import annotations

from collections import Counter, defaultdict
from functools import lru_cache
import math
import re
import time
import unicodedata

from shared.amount import number
from ingestion.lib.node_tables import (
    DOCUMENT_NUMBER, NON_AMOUNT_WORD, ByTop, _contains, _coverage_word, _document_notation, _exclusion_hit,
    _notation_context, _word_key, validate_exclusions)


def _word_digits(text):
    return _digits(str(text))


@lru_cache(maxsize=2 ** 16)
def _digits(text):
    return re.sub(r'[^0-9]', '', unicodedata.normalize('NFKC', text))


TOTAL_LABELS = frozenset({'歳出合計', '歳出総計', '歳入合計', '歳入総計'})


PERCENT_WORD = re.compile(r'[△▲\-－―—]?[0-9][0-9,\.]*[％%]|[(（][0-9][0-9,\.]*[％%][)）]')


CODE_WORD = re.compile(r'[0-9０-９]+[^0-9０-９,△▲\-－―—\.\(\)（）<>＜＞％%円]+')


UNIT_PRICE_WORDS = re.compile(r'[0-9][0-9,]*円×延?')
CALCULATION_PHRASE = re.compile(r'[0-9]{1,3}(?:,[0-9]{3})*円×[0-9]+(?:人|名|件|回|日|月|か月)(?:×[0-9]+(?:人|名|件|回|日|月|か月))+')
QUANTITY_PHRASE = re.compile(
    r'(?:[^0-9円]|[0-9][0-9,]*(?:人|名|件|食|回|日|個|台|戸|世帯|本|床|箇所|校|番|丁目|歳|か月|カ月|ヶ月|ヵ月|号|基|m2|㎡|km|m|ｍ|年|月|路線|園|冊|区画|泊))+'
    r'|(?:令和|平成|昭和|大正|明治)[0-9]+[～〜~](?:令和|平成|昭和)?[0-9]+年度?[^0-9円]*'
    r'|[0-9][0-9,]*円(?:×?延|×)?[0-9][0-9,]*(?:人|名|件|回|日|個|台|戸|世帯|本|冊|校|園)'
    r'|' + UNIT_PRICE_WORDS.pattern)


ABBREVIATED_DATE = re.compile(r'[0-9]{2,6}(?:から|より)(?:流用|充用)[^0-9円]*')
ERA_INITIAL_DATE = re.compile(r'[(（]?[RHS][0-9]{1,2}[.．](?:0?[1-9]|1[0-2])[.．](?:0?[1-9]|[12][0-9]|3[01])[)）]?')


FISCAL_YEAR_DOCUMENT_NUMBER = re.compile(
    DOCUMENT_NUMBER.pattern.replace('[0-9]+年)', '[0-9]+年度?)')
    .replace('(?:議案)?(?:(?:市|区|町|村)?議会議決', '[・．.、,]?(?:議案)?(?:(?:市|区|町|村)?議会議決'))
assert FISCAL_YEAR_DOCUMENT_NUMBER.pattern != DOCUMENT_NUMBER.pattern and '年度?)' in FISCAL_YEAR_DOCUMENT_NUMBER.pattern \
    and "[・．.、,]?(?:議案)?(?:(?:市|区|町|村)?議会議決" in FISCAL_YEAR_DOCUMENT_NUMBER.pattern


ORDINAL_PHRASE = re.compile(r'(?:[^0-9,円]|第[0-9]+(?:款|項|目|節|条|土曜日|ブロック|期|農園?)|[0-9]+ブロック|同[款項目節][0-9]+)+')


FOOTER_TOP = 795.0


LEVEL_MARKS = ('款', '項', '目', '節')


def _level_marks(code, level):
    if not code or level not in LEVEL_MARKS:
        return ()
    return (f'{code}{level}', f'第{code}{level}', f'({level}){code}')


def _amount_shaped(key):
    return bool(re.search(r'[0-9]+(?:,[0-9]+)+|[0-9,]+円|(?<![0-9])[△▲\-－―—][0-9]', key))


def _printed_sums(row):
    items = sorted(row, key=lambda item: item[0][0])
    if any(box[2] < earlier[2] for (earlier, _), (box, _) in zip(items, items[1:])):
        return None
    found = set()
    for start in range(len(items)):
        joined = ''
        for index in range(start, len(items)):
            if index > start and items[index][0][0] - items[index - 1][0][2] > 12:
                break
            joined += items[index][1]
            if (value := number(joined)) is not None:
                found.add(value)
    return found


def _verified_total_boxes(words, tables, amount_columns, tolerance, candidate_baselines):
    baselines = defaultdict(list)
    total_labels = defaultdict(list)
    originals = {}
    for raw in words:
        page, box, text = _coverage_word(raw)
        if _word_key(text) in ('計', '合計', '小計') or _word_key(text) in TOTAL_LABELS:
            total_labels[page, round(box[1])].append(box)
        glued = re.fullmatch(r'([0-9,△▲\-－―—]+)(明許|事故|逓次)', _word_key(text))
        if glued and (page, round(box[1])) in candidate_baselines:
            width = lambda chars: sum(.5 if ord(c) < 128 else 1.0 for c in chars)
            share = width(text[:text.rfind(glued[2])]) / width(text)
            part = (box[0], box[1], box[0] + (box[2] - box[0]) * share, box[3])
            originals[page, tuple(part)] = tuple(box)
            box, text = part, glued[1]
        if (page, round(box[1])) in candidate_baselines and re.fullmatch(r'[0-9,△▲\-－―—]+', _word_key(text)):
            baselines[page, round(box[1])].append((box, text))

    labels_by_page = defaultdict(list)
    for (page, y), labels in total_labels.items():
        labels_by_page[page].append((y, labels))

    def labels_on(page, y):
        return [box for offset in range(-4, 3) for box in total_labels.get((page, y + offset), ())
                if box[3] > y + 4]

    verified = set()
    for table in tables:
        nodes = {n['node_key']: n for n in table.nodes}
        siblings = defaultdict(list)
        amount_lookup = defaultdict(list)
        parent_amounts = defaultdict(list)
        for amount in table.amounts:
            node = nodes.get(amount['node_key'])
            if (node is None or node['axis_header'] == '注記' or any(amount[k] is None for k in ('physical_page', 'x0', 'y0', 'x1', 'y1'))
                    or number(amount['amount_text']) is None):
                continue
            identity = (node['parent_node_key'], node['axis_header'], node['level_header'],
                        amount['header_path'], amount['unit_text'])
            siblings[identity].append(amount)
            amount_lookup[amount['node_key'], amount['header_path'], amount['unit_text']].append(amount)
            parent_amounts[amount['node_key'], amount['unit_text']].append(amount)
        node_groups = defaultdict(list)
        headers = defaultdict(set)
        for node in table.nodes:
            if node['axis_header'] != '注記':
                node_groups[node['parent_node_key'], node['axis_header'], node['level_header']].append(node)
        for identity in siblings:
            headers[identity[1:3]].add(identity[-2:])
        zero_groups = []
        for identity, children in node_groups.items():
            located = [n for n in children if n['physical_page'] is not None and n['y1'] is not None]
            if not located:
                continue
            for header, unit in headers[identity[1:]]:
                if (*identity, header, unit) in siblings:
                    continue
                columns = [c['x_range'] for c in amount_columns
                           if c.get('header') in (header, header.split('／')[-1])]
                if len(columns) == 1:
                    zero_groups.append(((*identity, header, unit), 0,
                                        max((n['physical_page'], n['y1']) for n in located),
                                        *columns[0], len(children), None))
        groups = list(siblings.items())
        for identity, amounts in siblings.items():
            pages = defaultdict(list)
            for amount in amounts:
                pages[amount['physical_page']].append(amount)
            if len(pages) > 1:
                groups.extend(((*identity[:-2], 'page', page, *identity[-2:]), values)
                              for page, values in pages.items())
        for identity, amounts in siblings.items():
            by_page = defaultdict(list)
            for amount in amounts:
                by_page[amount['physical_page']].append(amount)
            for page, values in by_page.items():
                left = min(a['x0'] for a in values)
                stops = sorted(y for y, labels in labels_by_page.get(page, ()) if any(b[2] <= left for b in labels))
                previous = float('-inf')
                for stop in stops:
                    segment = [a for a in values if previous < a['y0'] < stop]
                    if segment:
                        groups.append(((*identity[:-2], 'segment', page, stop, *identity[-2:]), segment))
                    previous = stop
        totals = zero_groups
        for identity, amounts in groups:
            header = identity[-2]
            columns = [entry['x_range'] for entry in amount_columns
                       if entry.get('header') in (header, header.split('／')[-1])]
            aligned = [span for span in columns if all(span[0] - tolerance <= (a['x0'] + a['x1']) / 2 <= span[1] + tolerance for a in amounts)]
            if len(aligned) == 1:
                left, right = aligned[0]
            else:
                left, right = min(a['x0'] for a in amounts), max(a['x1'] for a in amounts)
            expected = sum(number(a['amount_text']) for a in amounts)
            parent_prints = [a for a in amount_lookup[identity[0], header, identity[-1]]
                             if number(a['amount_text']) == expected and a['x0'] is not None
                             and a['x0'] < right + tolerance and left - tolerance < a['x1']]
            if parent_prints:
                left = min(left, min(a['x0'] for a in parent_prints))
                right = max(right, max(a['x1'] for a in parent_prints))
            first = {}
            for amount in amounts:
                if (top := nodes[amount['node_key']]['y0']) is not None:
                    first[amount['physical_page']] = min(first.get(amount['physical_page'], top), top)
            totals.append((identity, expected,
                           max((a['physical_page'], a['y1']) for a in amounts), left, right, len(amounts), first))
        named_lines = defaultdict(list)
        for raw in words:
            p, b, text = _coverage_word(raw)
            named_lines[p, round(b[1])].append((b, _word_key(text)))
        balance_cache = {(identity[0], expected, identity[-1]):
                         any(number(a['amount_text']) == expected for a in parent_amounts[identity[0], identity[-1]])
                         for identity, expected, *_ in totals}
        by_expected = defaultdict(list)
        for index, total in enumerate(totals):
            by_expected[total[1]].append(index)
        matched_rows = []
        established = defaultdict(list)
        for (page, y), row in baselines.items():
            matches = defaultdict(list)
            printed_sums = _printed_sums(row)
            chosen = range(len(totals)) if printed_sums is None else sorted(
                index for value in printed_sums for index in by_expected.get(value, ()))
            for identity, expected, last, left, right, sibling_count, first in (totals[index] for index in chosen):
                leading = first is not None and page in first and 0 < first[page] - y <= 30
                after = (page, y) > last
                parent_balance = balance_cache[identity[0], expected, identity[-1]]
                if not after and not leading:
                    label_possible = labels_on(page, y) or any(
                        _word_key(identity[-2].split('／')[-1]) == text for _, text in named_lines[page, y])
                    if not parent_balance or not label_possible:
                        continue
                parts = sorted(((box, text) for box, text in row
                                if box[0] < right + tolerance and left - tolerance < box[2]),
                               key=lambda item: item[0][0])
                runs = []
                for part in parts:
                    if not runs or part[0][0] - runs[-1][-1][0][2] > 12:
                        runs.append([])
                    runs[-1].append(part)
                exact = [run[start:end] for run in runs
                         for start in range(len(run)) for end in range(start + 1, len(run) + 1)
                         if number(''.join(text for _, text in run[start:end])) == expected]
                parts = exact[0] if len(exact) == 1 else []
                labeled = parts and any(box[2] <= parts[0][0][0] for box in labels_on(page, y))
                if parts and any(_word_key(identity[-2].split('／')[-1]) == text and box[2] <= parts[0][0][0]
                                 for box, text in named_lines[page, y]):
                    labeled = True
                if not after and not leading and not (labeled and parent_balance):
                    continue
                if leading:
                    parent = nodes.get(identity[0])
                    known = amount_lookup[identity[0], identity[-2], identity[-1]]
                    if parent is None or len(known) != 1 or number(known[0]['amount_text']) != expected:
                        continue
                    labeled = True
                if (parts and (sibling_count >= 2 or labeled)
                        and number(''.join(text for _, text in parts)) == expected):
                    if (leading or labeled) and expected != 0:
                        verified.update((page, tuple(box)) for box, _ in parts)
                    matches[identity[:-2]].append((identity[-2], expected, parts))
            for identity, group in matches.items():
                nonzero = [(header, {tuple(box) for box, _ in parts})
                           for header, expected, parts in group if expected != 0]
                independent = any(left_header != right_header and not left_boxes.intersection(right_boxes)
                                  for index, (left_header, left_boxes) in enumerate(nonzero)
                                  for right_header, right_boxes in nonzero[index + 1:])
                labeled = any(any(label[2] <= parts[0][0][0]
                                                    for label in labels_on(page, y))
                              for _, expected, parts in group)
                if independent or labeled:
                    verified.update((page, tuple(box)) for _, expected, parts in group
                                    if independent or labeled for box, _ in parts)
                    height = max(box[3] - box[1] for _, _, parts in group for box, _ in parts)
                    established[page, identity].append((y, height))
            matched_rows.append((page, y, matches))
        for page, y, matches in matched_rows:
            for identity, group in matches.items():
                if any(0 < y - top <= 3 * height for top, height in established[page, identity]):
                    verified.update((page, tuple(box)) for _, expected, parts in group
                                    if expected != 0 for box, _ in parts)
    return {(page, originals.get((page, box), box)) for page, box in verified}


def _continued_subject_boxes(words, control_tables, tolerance):
    by_page = defaultdict(list)
    for raw in words:
        page, box, text = _coverage_word(raw)
        by_page[page].append((box, _word_key(text)))
    page_headers = {}
    page_codes = {}
    for page, printed in by_page.items():
        headers = [(box, text) for box, text in printed
                   if text.strip('()（）') in ('款', '項', '目', '款項', '款項目')]
        if {'款', '項', '目'} <= set(''.join(text.strip('()（）') for _, text in headers)):
            page_headers[page] = headers
            numeric = defaultdict(list)
            digits = sorted(((box, text) for box, text in printed if re.fullmatch(r'[0-9]+', text)), key=lambda item: (round(item[0][1]), item[0][0]))
            for start, (box, text) in enumerate(digits):
                numeric[text].append((box, [box]))
                joined, parts = text, [box]
                for next_box, next_text in digits[start + 1:start + 3]:
                    if abs(next_box[1] - box[1]) > 2 or not -tolerance <= next_box[0] - parts[-1][2] <= tolerance:
                        break
                    joined += next_text
                    parts.append(next_box)
                    union = (box[0], min(b[1] for b in parts), next_box[2], max(b[3] for b in parts))
                    numeric[joined].append((union, list(parts)))
            fragments = {tuple(part) for values in numeric.values() for _, parts in values
                         if len(parts) > 1 for part in parts}
            whole = {tuple(box) for box, text in digits if len(text) > 1}
            page_codes[page] = {text:[(box, parts) for box, parts in values
                                     if len(parts) > 1 or tuple(box) not in fragments or tuple(box) in whole]
                                for text, values in numeric.items()}
    code_words = {page: ByTop((box, text) for box, text in printed
                              if text and _word_digits(text) and not _amount_shaped(text))
                  for page, printed in by_page.items()}
    matched = set()
    for table in control_tables:
        nodes = {n['node_key']: n for n in table.nodes}
        code_columns = defaultdict(set)
        for node in table.nodes:
            if node['level_header'] not in ('款', '項', '目') or node['x0'] is None or node['physical_page'] not in code_words:
                continue
            for box, text in code_words[node['physical_page']].between(node['y0'] - tolerance, node['y1'] + tolerance):
                if _word_key(str(node['code_text'] or '') + str(node['name_text'] or '')).startswith(text) and abs(box[0] - node['x0']) <= tolerance and node['y0'] - tolerance <= box[1] <= node['y1'] + tolerance:
                    code_columns[node['level_header']].add(round(box[0], 1))
        in_columns = {}

        def printed_codes(page, level, code):
            if (page, level, code) not in in_columns:
                in_columns[page, level, code] = [
                    (box, parts) for box, parts in page_codes[page].get(code, ())
                    if any(abs(box[0] - x) <= max(tolerance, (box[2] - box[0]) / 2) for x in code_columns[level])]
            return in_columns[page, level, code]
        headed = {}

        def under_headers(code):
            if code not in headed:
                headed[code] = [(page, first, parts) for page, headers in page_headers.items()
                                for first, parts in printed_codes(page, '款', code)
                                if any(0 < first[1] - header[1] <= 6 * (header[3] - header[1]) for header, _ in headers)]
            return headed[code]
        for moku in table.nodes:
            if moku['level_header'] != '目':
                continue
            chain = [moku]
            while chain[-1]['parent_node_key'] in nodes:
                chain.append(nodes[chain[-1]['parent_node_key']])
            chain.reverse()
            if [n['level_header'] for n in chain] != ['款', '項', '目'] or any(
                    n['code_text'] is None or n['x0'] is None for n in chain):
                continue
            for page, first, first_parts in under_headers(_word_key(chain[0]['code_text'])):
                row = list(first_parts)
                for node in chain[1:]:
                    hits = [parts for box, parts in printed_codes(page, node['level_header'], _word_key(node['code_text']))
                            if abs(box[1] - first[1]) <= 2]
                    if len(hits) != 1:
                        break
                    row.extend(hits[0])
                matched.update((page, tuple(box)) for box in row)
    return matched


RATE = re.compile(r'[<＜(（]?[△▲]?[0-9][0-9,.]*[%％](?:増|減)?[>＞)）]?')
RECHECKED = ('non_amount', 'reported')


def _apply_recheck(normalized, words, amount_columns, recheck):
    index = recheck.context_index((_coverage_word(w) for w in words), amount_columns)

    def context(w):
        return index.context(w['page'], w['bbox'], w['text'])
    asked = [w for w in normalized if w['covered'] in RECHECKED and w.get('form') != 'document_number']
    blocked = [w for w in normalized if w['covered'] == 'blocked']
    contexts = [context(w) for w in asked]
    try:
        probabilities = recheck.answers(contexts)
    except recheck.unavailable:
        if not blocked:
            raise
        asked, contexts, probabilities = [], [], []
    answers, stopped = {}, 0
    for w, c, p in zip(asked, contexts, probabilities):
        answers[recheck.fingerprint(c)] = p
        w['jev'] = p
        if p >= recheck.threshold:
            w['rule'], w['covered'] = w['covered'], 'jev_blocked'
            stopped += 1
    hints = recheck.answers([context(w) for w in blocked], required=False) if blocked else []
    for w, p in zip(blocked, hints):
        if p is not None:
            w['jev'] = p
    return {'answers': answers, 'asked': len(asked), 'stopped': stopped,
            'hinted': sum(p is not None for p in hints)}


def _by_top(entries):
    by_page = defaultdict(list)
    for box, entry, page in entries:
        by_page[page].append((box, entry))
    return {page: ByTop(found) for page, found in by_page.items()}


def check_digit_coverage(words, tables, *, tolerance=0.5, exclusions=(), amount_columns=(), control_tables=(),
                         recheck=None):
    started = time.perf_counter()
    if tolerance < 0 or not math.isfinite(tolerance):
        raise ValueError('Coverage tolerance must be a nonnegative finite number')
    exclusions = validate_exclusions(exclusions)
    exclusion_counts = [0] * len(exclusions)
    exclusions_by_page = defaultdict(list)
    for index, entry in enumerate(exclusions):
        pages = [entry['page']] if 'bbox' in entry else [
            page for first, last in entry['pages'] for page in range(first, last + 1)]
        for page in pages:
            exclusions_by_page[page].append((index, entry))
    normalized = []
    for word in words:
        page, box, text = _coverage_word(word)
        digits = _word_digits(text)
        if digits:
            normalized.append({'page': page, 'bbox': list(box), 'text': text,
                               'digits': digits, 'key': _word_key(text), 'covered': None})
    positioned = [a for a in tables.amounts
                  if a['physical_page'] is not None and None not in (a['x0'], a['y0'], a['x1'], a['y1'])]
    amounts_on = _by_top(((a['x0'], a['y0'], a['x1'], a['y1']), a, a['physical_page']) for a in positioned)
    bands, bands_from = [], 'rows'
    if amount_columns:
        bands_from = 'columns'
        grouped = defaultdict(list)
        for entry in amount_columns:
            grouped[entry.get('header')].append(tuple(entry['x_range']))
        for spans in grouped.values():
            merged = []
            for left, right in sorted(spans):
                if merged and left <= merged[-1][1] + 10:
                    merged[-1][1] = max(merged[-1][1], right)
                else:
                    merged.append([left, right])
            bands.extend(merged)
    else:
        for left, right in sorted((a['x0'], a['x1']) for a in positioned if re.search(r'\d', a['amount_text'] or '')):
            if bands and left <= bands[-1][1] + 10:
                bands[-1][1] = max(bands[-1][1], right)
            else:
                bands.append([left, right])

    paged = defaultdict(list)
    if amount_columns and all('page' in entry for entry in amount_columns):
        for entry in amount_columns:
            paged[entry['page']].append((*entry['x_range'], entry.get('y_ranges')))

    def in_band(word):
        center = (word['bbox'][0] + word['bbox'][2]) / 2
        middle = (word['bbox'][1] + word['bbox'][3]) / 2
        if paged:
            return any(left - tolerance <= center <= right + tolerance
                       and (heights is None or any(top <= middle <= bottom for top, bottom in heights))
                       for left, right, heights in paged.get(word['page'], ()))
        return any(left - tolerance <= center <= right + tolerance for left, right in bands)

    words_on = _by_top((w['bbox'], w, w['page']) for w in normalized)
    nothing = ByTop(())
    for amount in positioned:
        box = (amount['x0'], amount['y0'], amount['x1'], amount['y1'])
        inside = sorted(
            (w for _, w in words_on.get(amount['physical_page'], nothing).between(box[1] - tolerance, box[3] + tolerance)
             if w['covered'] is None and _contains(box, w['bbox'], tolerance)),
            key=lambda w: (w['bbox'][1], w['bbox'][0]))
        for w in inside:
            w['covered'] = 'amount'
    for amount in positioned:
        box = (amount['x0'], amount['y0'], amount['x1'], amount['y1'])
        printed = words_on.get(amount['physical_page'], nothing)
        parts = sorted((w for _, w in printed.between(box[1] - printed.tallest, box[3])
                        if w['bbox'][0] < box[2] + tolerance and box[0] - tolerance < w['bbox'][2]
                        and min(box[3], w['bbox'][3]) - max(box[1], w['bbox'][1])
                        >= min(box[3] - box[1], w['bbox'][3] - w['bbox'][1]) / 2),
                       key=lambda w: (w['bbox'][0], w['bbox'][1]))
        if any(w['covered'] is None for w in parts) \
                and ''.join(w['digits'] for w in parts) == _word_digits(amount['amount_text']):
            for word in parts:
                if word['covered'] is None:
                    word['covered'] = 'amount_fragments'
    for word in normalized:
        if word['covered'] is not None:
            continue
        parts = sorted(
            (a for _, a in amounts_on.get(word['page'], nothing).between(word['bbox'][1] - tolerance, word['bbox'][3] + tolerance)
             if _contains(tuple(word['bbox']), (a['x0'], a['y0'], a['x1'], a['y1']), tolerance)),
            key=lambda a: (a['x0'], a['y0']))
        if len(parts) >= 2 and ''.join(_word_digits(a['amount_text']) for a in parts) == word['digits']:
            word['covered'] = 'split_amount'
    nodes_on = _by_top(((n['x0'], n['y0'], n['x1'], n['y1']), n, n['physical_page']) for n in tables.nodes
                       if n['physical_page'] is not None and None not in (n['x0'], n['y0'], n['x1'], n['y1']))
    for word in normalized:
        if word['covered'] is not None:
            continue
        printed = nodes_on.get(word['page'], nothing)
        for _, node in printed.between(word['bbox'][1] - printed.tallest - tolerance, word['bbox'][1] + tolerance):
            if not _contains((node['x0'], node['y0'], node['x1'], node['y1']), word['bbox'], tolerance):
                continue
            code = _word_key(str(node.get('code_text') or ''))
            printed = code + _word_key(str(node.get('name_text') or ''))
            key = re.sub(r'^[〇○●◎□■◇◆]', '', word['key'].rstrip('.') or word['key'])
            if key and (key == code or key.removesuffix('件') + '件' in printed or not _amount_shaped(key) and (
                    key in printed or re.sub(r'[()（）]', '', key) in re.sub(r'[()（）]', '', printed)
                    or key in _level_marks(code, node.get('level_header')))):
                word['covered'] = 'label'
                break
    excluded_on = {page: [entry for _, entry in entries] for page, entries in exclusions_by_page.items()}
    for word in normalized:
        if word['covered'] is None:
            candidates = exclusions_by_page.get(word['page'], ())
            hit = _exclusion_hit(word, excluded_on.get(word['page'], ()), tolerance)
            if hit is not None:
                word['covered'] = 'excluded'
                exclusion_counts[candidates[hit][0]] += 1
    for word in normalized:
        if word['covered'] is None and (NON_AMOUNT_WORD.fullmatch(_word_key(word['text']))
                                        or ERA_INITIAL_DATE.fullmatch(_word_key(word['text']))):
            word['covered'] = 'non_amount'
    for word in normalized:
        if word['covered'] is None and PERCENT_WORD.fullmatch(_word_key(word['text'])):
            word['covered'] = 'non_amount'
    for word in normalized:
        if word['covered'] is None and CODE_WORD.fullmatch(_word_key(word['text'])):
            word['covered'] = 'non_amount'
    for word in normalized:
        if word['covered'] is None and re.fullmatch(r'[0-9０-９]+', _word_key(word['text'])) \
                and isinstance(word['page'], int) and word['bbox'][3] > FOOTER_TOP:
            word['covered'] = 'non_amount'
    document_boxes = set()
    non_amount_boxes, lines, merged_lines = _notation_context(
        words, lambda text: (_document_notation(text) or FISCAL_YEAR_DOCUMENT_NUMBER.fullmatch(text)
                             or QUANTITY_PHRASE.fullmatch(text) or ORDINAL_PHRASE.fullmatch(text) or ABBREVIATED_DATE.fullmatch(text)),
        strong=lambda text, numbers_apart: bool(FISCAL_YEAR_DOCUMENT_NUMBER.fullmatch(text) or UNIT_PRICE_WORDS.fullmatch(text)
                                 or not numbers_apart and CALCULATION_PHRASE.fullmatch(text)),
        strong_boxes=document_boxes)
    for word in normalized:
        if word['covered'] in (None, 'non_amount') and (word['page'], tuple(word['bbox'])) in document_boxes:
            word['covered'], word['form'] = 'non_amount', 'document_number'
    for word in normalized:
        if word['covered'] is None and (word['page'], tuple(word['bbox'])) in non_amount_boxes:
            word['covered'] = 'non_amount'
    for word in normalized:
        if word['covered'] is not None or not re.fullmatch(r'[0-9][0-9,]*(?:[・･][0-9][0-9,]*)*', word['key']):
            continue
        adjacent = [part for offset in range(-2, 3)
                    for part in lines.get((word['page'], round(word['bbox'][1]) + offset), ())]
        for b, text in adjacent:
            if abs(b[1] - word['bbox'][1]) <= 2 and 0 <= b[0] - word['bbox'][2] <= 5:
                if re.match(r'(?:人|名|件|食|回|日|個|台|戸|世帯|本|床|箇所|校|番|丁目|歳|か月|号|基|㎡|km|路線)', _word_key(text)):
                    word['covered'] = 'non_amount'
                    break
    for word in normalized:
        if word['covered'] is None and RATE.fullmatch(word['key']):
            word['covered'] = 'non_amount'
    percent_marks = defaultdict(list)
    percent_units = defaultdict(list)
    for word in words:
        try:
            page, box, text = _coverage_word(word)
        except (KeyError, TypeError, ValueError):
            continue
        if isinstance(page, int) and re.fullmatch(r'[％%]', _word_key(text)):
            percent_marks[(page, round(box[1]))].append(box[0])
            percent_units[page].append(box)
    for word in normalized:
        if word['covered'] is not None:
            continue
        if not re.fullmatch(r'[0-9][0-9,\.]*', word['key']) or not isinstance(word['page'], int):
            continue
        for mark_x in percent_marks.get((word['page'], round(word['bbox'][1])), []):
            if 0 <= mark_x - word['bbox'][2] <= 5:
                word['covered'] = 'non_amount'
                break
    for word in normalized:
        if word['covered'] is not None or not re.fullmatch(r'[0-9]+(?:\.[0-9]+)?', word['key']):
            continue
        for box in percent_units.get(word['page'], ()):
            if (0 < word['bbox'][1] - box[1] <= 20
                    and box[0] - 5 <= word['bbox'][2] <= box[2] + tolerance):
                word['covered'] = 'non_amount'
                break
    total_baselines = defaultdict(list)
    for (page, y), line in merged_lines.items():
        printed = ''.join(text for _, text in sorted(line))
        if any(label in printed for label in TOTAL_LABELS):
            total_baselines[page].append(y)
    for word in normalized:
        if word['covered'] is None and isinstance(word['page'], int) \
                and any(abs(y - word['bbox'][1]) <= 2 for y in total_baselines.get(word['page'], ())):
            word['covered'] = 'total'
    total_boxes = _verified_total_boxes(
        words, control_tables or (tables,), amount_columns, tolerance,
        {(word['page'], round(word['bbox'][1])) for word in normalized if word['covered'] is None or word['covered'] == 'total'})
    for word in normalized:
        if word['covered'] is None and (word['page'], tuple(word['bbox'])) in total_boxes:
            word['covered'] = 'verified_total'
    repeated = _continued_subject_boxes(words, control_tables or (tables,), tolerance)
    for word in normalized:
        if word['covered'] is None and (word['page'], tuple(word['bbox'])) in repeated:
            word['covered'] = 'label'
    for word in normalized:
        if word['covered'] is None:
            word['covered'] = 'blocked' if in_band(word) else 'reported'
    jev = _apply_recheck(normalized, words, amount_columns, recheck) if recheck is not None else None

    def listed(w):
        item = {'page': w['page'], 'bbox': w['bbox'], 'text': w['text']}
        if w.get('jev') is not None:
            item['jev'] = w['jev']
        if w.get('rule'):
            item['rule'] = w['rule']
        return item
    blocked = [listed(w) for w in normalized if w['covered'] in ('blocked', 'jev_blocked')]
    reported = [listed(w) for w in normalized if w['covered'] == 'reported']
    blocked.sort(key=lambda w: (w['page'] if isinstance(w['page'], int) else 0, w['bbox'][1], w['bbox'][0]))
    reported.sort(key=lambda w: (w['page'] if isinstance(w['page'], int) else 0, w['bbox'][1], w['bbox'][0]))
    counts = dict(Counter(w['covered'] for w in normalized))
    applied = [{'kind': e['kind'], 'reason': e['reason'], 'words': n}
               for e, n in zip(exclusions, exclusion_counts)]
    return {'passed': not blocked, 'counts': counts,
            'digit_words': len(normalized), 'uncovered': blocked, 'reported': reported,
            'bands_from': bands_from, 'exclusions': applied, 'jev': jev,
            'elapsed': time.perf_counter() - started}
