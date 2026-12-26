from __future__ import annotations

from shared.amount import number
from ingestion.generic.notes import kind_of
from ingestion.lib.node_tables import amount_phase

TRANSFER_KINDS = frozenset({'充用', '流用'})
FUNDING_SUFFIXES = ('支出金', '補助金', '交付金', '負担金', '委託金', '使用料', '手数料',
                    '収入', '基金利子', '繰入金', '繰越金', '諸収入', '寄附金', '市債', '分担金')
NOTE_AMOUNT_HEADER = '注記金額'
PROJECT_AXES = ('説明', '細節', '備考', '事業名', '節')
MAX_SUBSET_NOTES = 20
MAX_SUBSET_SUMS = 100000


def is_transfer_note(name: str | None) -> bool:
    return kind_of(name or '', words=True) in TRANSFER_KINDS


def is_funding_note(name: str | None) -> bool:
    text = (name or '').strip().strip(' \u3000')
    return bool(text) and text.endswith(FUNDING_SUFFIXES)


def _subset_summing_to(notes: list[tuple[str, int]], target: int) -> list[tuple[str, int]] | None:
    if sum(value for _, value in notes) == target:
        return list(notes)
    if len(notes) > MAX_SUBSET_NOTES:
        return None
    sums: dict[int, list[tuple[str, int]]] = {0: []}
    for item in notes:
        for total, picked in list(sums.items()):
            following = total + item[1]
            if following <= target and following not in sums:
                sums[following] = [*picked, item]
                if len(sums) > MAX_SUBSET_SUMS:
                    return None
    return sums.get(target) or None


def _project_axis(nodes: list[dict]) -> str | None:
    axes = {node['axis_header'] for node in nodes}
    for axis in PROJECT_AXES:
        if axis in axes:
            return axis
    return None


def describe(item: dict) -> str:
    page = f'p{item["page"]} ' if item.get('page') else ''
    if item['kind'] == 'transfer_note':
        return f'{page}{item["name"]}: 充用・流用の注記に金額 {item["amount"]}{item["unit"]} がある'
    names = '、'.join(item['matched_names'][:5])
    more = ' ほか' if len(item['matched_names']) > 5 else ''
    return (f'{page}{item["name"]} {item["amount"]}{item["unit"]}: '
            f'注記 {names}{more} の合計と一致する（注記 {item["note_count"]} 件のうち '
            f'{len(item["matched_names"])} 件）')


def check_note_drop(nodes: list[dict], amounts: list[dict], document_kind: str = 'settlement') -> list[dict]:
    values: dict[str, dict[tuple[str, str], int | None]] = {}
    for amount in amounts:
        values.setdefault(amount['node_key'], {})[(amount['header_path'], amount['unit_text'])] = number(
            amount['amount_text'])
    children: dict[str | None, list[dict]] = {}
    for node in nodes:
        children.setdefault(node.get('parent_node_key'), []).append(node)
    found = []
    if document_kind == 'initial':
        for node in nodes:
            if node['axis_header'] != '注記' or not is_transfer_note(node.get('name_text')):
                continue
            priced = [(value, unit) for (header, unit), value in values.get(node['node_key'], {}).items()
                      if header == NOTE_AMOUNT_HEADER and value]
            if not priced:
                continue
            amount, unit = max(priced, key=lambda item: abs(item[0]))
            found.append({'kind': 'transfer_note', 'page': node.get('physical_page'),
                          'name': node.get('name_text'), 'amount': amount, 'unit': unit})
    if not (project_axis := _project_axis(nodes)):
        return found
    target = 'executed' if document_kind == 'settlement' else 'approved'
    for node in nodes:
        if node['axis_header'] != '科目' or node.get('level_header') != '目':
            continue
        kids = children.get(node['node_key'], [])
        if any(kid['axis_header'] == project_axis for kid in kids):
            continue
        priced_amounts: dict[str, int] = {}
        for (header, unit), value in values.get(node['node_key'], {}).items():
            if value and amount_phase(header, document_kind, '科目', '目') == target:
                priced_amounts[unit] = priced_amounts.get(unit, 0) + value
        if not priced_amounts:
            continue
        notes = [kid for kid in kids if kid['axis_header'] == '注記'
                 and not is_transfer_note(kid.get('name_text')) and not is_funding_note(kid.get('name_text'))]
        if not notes:
            continue
        for unit, moku_amount in sorted(priced_amounts.items()):
            priced = sorted((kid.get('name_text') or '', value)
                            for kid in notes for (header, u), value in values.get(kid['node_key'], {}).items()
                            if header == NOTE_AMOUNT_HEADER and u == unit and value and value > 0)
            if not priced:
                continue
            matched = _subset_summing_to(priced, moku_amount)
            if matched:
                found.append({'kind': 'dropped_project', 'page': node.get('physical_page'),
                              'name': node.get('name_text'), 'amount': moku_amount, 'unit': unit,
                              'matched_names': [name for name, _ in matched], 'note_count': len(priced)})
    return found
