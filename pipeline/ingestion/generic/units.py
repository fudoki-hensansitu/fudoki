from __future__ import annotations

import re

from ingestion.generic.layout import UNIT as PRINTED, Band, Logical, normalize

COLUMN_MARK = re.compile(r'[(（](百万円|千円|円)[)）]')
DEFAULTS = {'settlement': '円', 'initial': '千円', 'supplementary': '千円'}
MULTIPLIER = {'円': 1, '千円': 1_000, '百万円': 1_000_000}
DIGITS = {'settlement': (10 ** 8, 10 ** 13), 'initial': (10 ** 5, 10 ** 10), 'supplementary': (10 ** 5, 10 ** 10)}


def column_mark(band: Band) -> str | None:
    found = COLUMN_MARK.search(''.join(band.header))
    if found:
        return found.group(1)
    if band.unit_mark:
        return band.unit_mark
    top = sorted(band.words, key=lambda w: w.y0)[:1]
    if top:
        word = top[0]
        line = sorted((w for w in band.words if min(w.y1, word.y1) - max(w.y0, word.y0) >= .5 * min(w.y1 - w.y0, word.y1 - word.y0)),
                      key=lambda w: w.x0)
        joined = ''.join(w.text for w in line)
        if joined in MULTIPLIER:
            return joined
    return top[0].text if top and top[0].text in MULTIPLIER else None


def resolve(logicals: list[Logical], document_kind: str) -> dict:
    sources = {'printed': 0, 'column mark': 0, 'carried': 0, 'default': 0}
    carried = None
    for logical in logicals:
        if logical.unit:
            sources['printed'] += 1
        else:
            mark = next((m for band in logical.bands if band.kind == 'amount' for m in [column_mark(band)] if m), None)
            if mark:
                logical.unit = mark
                sources['column mark'] += 1
            elif carried:
                logical.unit = carried
                sources['carried'] += 1
            else:
                logical.unit = DEFAULTS.get(document_kind)
                sources['default'] += 1
        carried = logical.unit
        for band in logical.bands:
            mark = column_mark(band) if band.kind == 'amount' and band.header else None
            if mark and mark != logical.unit:
                logical.column_units['／'.join(band.header)] = mark
    return sources


def _phase(document_kind: str) -> str:
    return 'executed' if document_kind == 'settlement' else 'approved'


def kan_entries(nodes: list[dict], amounts: list[dict], document_kind: str
                ) -> tuple[list[tuple[dict, int, str | None]], list[dict]]:
    from ingestion.generic.headers import dictionary_header
    from ingestion.lib.node_tables import amount_phase
    from shared.amount import number
    phase = _phase(document_kind)
    printed: dict[str, list[tuple[int, str | None]]] = {}
    for amount in amounts:
        if number(amount['amount_text']) is not None and \
                amount_phase(dictionary_header(amount['header_path'], document_kind), document_kind, '科目', '款') == phase:
            printed.setdefault(amount['node_key'], []).append((number(amount['amount_text']), amount.get('unit_text')))
    yen = lambda value, unit: value * MULTIPLIER[unit] if unit in MULTIPLIER else (value, unit)
    roots = [n for n in nodes if n['axis_header'] == '科目' and n['parent_node_key'] is None and n['node_key'] in printed]
    if not roots:
        subject = {n['node_key']: n for n in nodes if n['axis_header'] == '科目'}
        def unprinted_above(node: dict) -> bool:
            parent = subject.get(node['parent_node_key'])
            return parent is None or (parent['node_key'] not in printed and unprinted_above(parent))
        roots = [n for n in subject.values() if n['node_key'] in printed and unprinted_above(n)]
    conflicts = [{'node': n, 'printed': printed[n['node_key']]} for n in roots
                 if len({yen(v, u) for v, u in printed[n['node_key']]}) > 1]
    first = {key: values[0] for key, values in printed.items()}
    runs: list[list[dict]] = []
    for node in roots:
        code = normalize(node.get('code_text') or '')
        previous = normalize(runs[-1][-1].get('code_text') or '') if runs else ''
        if not runs or not (code.isdigit() and previous.isdigit() and int(code) > int(previous)):
            runs.append([])
        runs[-1].append(node)
    signature = lambda run: tuple((normalize(n.get('code_text') or ''), normalize(n.get('name_text') or ''), *first[n['node_key']])
                                  for n in run if first[n['node_key']][0] != 0)
    seen, entries = set(), []
    for run in runs:
        key = signature(run)
        named = all(code and name for code, name, *_ in key)
        if named and key in seen:
            continue
        seen.add(key)
        entries += [(n, *first[n['node_key']]) for n in run]
    return entries, conflicts


def general_total(nodes: list[dict], amounts: list[dict], document_kind: str) -> int | None:
    found, conflicts = kan_entries(nodes, amounts, document_kind)
    entries = [(value, unit) for _, value, unit in found if unit]
    if conflicts:
        return None
    return sum(value * MULTIPLIER.get(unit, 1) for value, unit in entries) if entries else None


def check(built, document_kind: str, account: str | None = None, partial: bool = False,
          direction: str = 'expenditure', rounded=None) -> dict:
    from ingestion.generic.headers import dictionary_header
    from ingestion.lib.node_tables import amount_phase
    from shared.amount import number
    phase = _phase(document_kind)
    printed = [n for n in built.notes if n.get('kind') == 'total amount' and n.get('header')
               and amount_phase(dictionary_header(n['header'], document_kind), document_kind, '科目', '款') == phase]
    entries, conflicts = kan_entries(built.nodes, built.amounts, document_kind)
    units = {unit for _, _, unit in entries}
    raw_sum = sum(value for _, value, _ in entries) if len(units) <= 1 else \
        sum(value * MULTIPLIER[unit] if unit in MULTIPLIER else 0 for _, value, unit in entries)
    scale = MULTIPLIER.get(next(iter(units)), 1) if len(units) == 1 and document_kind == 'settlement' else 1
    low, high = DIGITS.get(document_kind, (0, float('inf')))
    fits = lambda value: low <= abs(value) < high or (scale > 1 and low <= abs(value) * scale < high)
    result = {'phase': phase, 'kan_sum': raw_sum, 'printed_total': None, 'sum_matches': None, 'digits': DIGITS.get(document_kind),
              'digits_ok': None, 'stopped': False,
              'conflicts': [{'code': c['node'].get('code_text'), 'name': c['node'].get('name_text'), 'printed': c['printed']}
                            for c in conflicts]}
    subject = {n['node_key']: n for n in built.nodes if n['axis_header'] == '科目'}
    subtotals: dict[str, int] = {}
    tops = set()
    for node, value, _ in entries:
        parent = subject.get(node['parent_node_key'])
        while parent:
            subtotals[parent['node_key']] = subtotals.get(parent['node_key'], 0) + value
            node, parent = parent, subject.get(parent['parent_node_key'])
        tops.add(node['node_key'])
    own = {number(a['amount_text']) for a in built.amounts if a['node_key'] in subject
           and amount_phase(dictionary_header(a['header_path'], document_kind), document_kind, '科目', '款') == phase}
    if len(units) <= 1 and len(tops) > 1:
        printed = [n for n in printed if '合計' in (n.get('label') or '')
                   or number(n['text']) not in {*subtotals.values(), *own}]
        printed = [n for n in printed if '合計' in (n.get('label') or '') or number(n['text']) != 0 or not raw_sum]
    if printed:
        named = [n for n in printed if '合計' in (n.get('label') or '')]
        named = [n for n in named if ('歳入' if direction == 'revenue' else '歳出') in n.get('label', '')] or named
        chosen = named[-1] if named else max(printed, key=lambda n: abs(number(n['text']) or 0))
        total = number(chosen['text'])
        result['total_label'] = chosen.get('label')
        result['printed_total'] = total
        if len(units) <= 1:
            result['sum_matches'] = total == raw_sum
            if rounded is not None and total is not None and total != raw_sum:
                result['sum_matches'] = result['rounded_match'] = rounded.module.close(total, raw_sum, len(entries))
        else:
            result['sum_matches'] = chosen.get('unit') in MULTIPLIER and None not in units and \
                total is not None and total * MULTIPLIER[chosen['unit']] == raw_sum
        if account == '一般会計' and not partial:
            result['digits_ok'] = total is not None and fits(total)
        result['stopped'] = not partial and (not result['sum_matches'] or result['digits_ok'] is False)
    elif raw_sum and account == '一般会計' and not partial:
        result['digits_ok'] = fits(raw_sum)
        result['stopped'] = not result['digits_ok']
    if conflicts:
        result['stopped'] = True
    result['partial'] = partial
    return result
