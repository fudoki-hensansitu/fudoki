from __future__ import annotations

from collections import Counter, defaultdict
from functools import cache

from shared.amount import number
from ingestion.lib.node_tables import amount_phase


UNDISTRIBUTED_PHASES = frozenset({'adjusted', '不用額'})
SCALE = {'円': 1, '千円': 1_000, '百万円': 1_000_000}
ROUNDED = '一致（子の単位で丸め）'
MATCHED = frozenset({'一致', ROUNDED})


def check_tree(nodes: list[dict], amounts: list[dict], document_kind: str = 'settlement',
               declared: list[dict] | None = None) -> dict:
    by_key = {n['node_key']: n for n in nodes}
    issues, results = [], []
    if len(by_key) != len(nodes):
        issues.append('ノードキーが重複する')
    groups = defaultdict(list)
    values = defaultdict(dict)
    for node in nodes:
        parent = node['parent_node_key']
        if parent is not None:
            if parent not in by_key:
                issues.append(f'親がない: {node["node_key"]}'); continue
            groups[(parent, node['axis_header'])].append(node['node_key'])
            chain, cursor = set(), node['node_key']
            while cursor is not None and cursor in by_key:
                if cursor in chain:
                    issues.append(f'親の循環: {cursor}'); break
                chain.add(cursor); cursor = by_key[cursor]['parent_node_key']
    for node in nodes:
        if (node['axis_header'] != '注記' and node.get('level_header') is None
                and not (node.get('name_text') or '').strip()):
            issues.append(f'名前の無いノード: p{node.get("physical_page")} {node.get("code_text")!r}')
    for amount in amounts:
        key = amount['node_key']
        if key not in by_key:
            issues.append(f'金額のノードがない: {key}'); continue
        if not amount['header_path'] or not amount['unit_text'] or number(amount['amount_text']) is None:
            issues.append(f'金額の見出し・単位・原文を解決できない: {key} p{amount.get("physical_page")} '
                          f'{amount["header_path"]!r} {amount["unit_text"]!r} {amount["amount_text"]!r}'); continue
        ident = (amount['header_path'], amount['unit_text'])
        value = number(amount['amount_text'])
        if ident in values[key] and values[key][ident] != value:
            issues.append(f'同じノード・見出しの金額が一致しない: {key}')
        values[key][ident] = value

    @cache
    def comparable(key):
        result = {}
        node = by_key[key]
        for (header, unit), value in values[key].items():
            phase = amount_phase(header, document_kind, node['axis_header'], node['level_header'])
            if phase is not None:
                result[phase, unit] = result.get((phase, unit), 0) + value
        return result

    target = 'executed' if document_kind == 'settlement' else 'approved'
    axes = {node['axis_header'] for node in nodes if node.get('level_header') is None}
    for key, printed in values.items():
        node = by_key[key]
        if node.get('level_header') is None:
            continue
        held = [header for header, _ in printed
                if amount_phase(header, document_kind, node['axis_header'], node['level_header']) == target]
        left = [header for header in held if header.split('／')[0] in axes]
        if 0 < len(left) < len(held):
            issues += [f'内訳の金額が科目に残る: p{node["physical_page"]} {node["name_text"]!r} {header}' for header in left]

    evaluating = set()

    @cache
    def value(key, axis, label, unit, exact=False):
        printed = values[key] if exact else comparable(key)
        if (label, unit) in printed:
            return printed[label, unit]
        identity = (key, axis, label, unit, exact)
        if identity in evaluating:
            return 0
        evaluating.add(identity)
        total = sum(value(child, axis, label, unit, exact) for child in groups[key, axis])
        evaluating.remove(identity)
        return total

    @cache
    def descendants(key, axis):
        result = {key}
        if not cyclic:
            for child in groups[key, axis]:
                result.update(descendants(child, axis))
        return frozenset(result)

    def coarser_sum(children, axis, label, unit):
        if unit not in SCALE:
            return None
        units = {u for child in children for lab, u in comparable(child) if lab == label}
        if len(units) != 1 or (coarse := next(iter(units))) not in SCALE or SCALE[coarse] <= SCALE[unit]:
            return None
        if any((label, coarse) not in comparable(child) for child in children):
            return None
        return coarse, sum(value(child, axis, label, coarse) for child in children)

    cyclic = any('親の循環' in issue for issue in issues)
    for (parent, axis), children in list(groups.items()):
        if axis == '注記':
            continue
        same_axis = axis == by_key[parent]['axis_header']
        parent_values = comparable(parent)
        child_keys = set().union(*(descendants(child, axis) for child in children))
        if not any(values[child] for child in child_keys):
            continue
        child_phases = {label for child in child_keys for label, _ in comparable(child)}
        child_headers = {header for child in child_keys for header, _ in values[child]}
        comparisons = [(label, unit, False) for label, unit in parent_values
                       if same_axis or label in child_phases]
        comparisons += [(header, unit, True) for header, unit in values[parent]
                        if header in child_headers and
                        amount_phase(header, document_kind, by_key[parent]['axis_header'],
                                     by_key[parent]['level_header']) is None]
        for label, unit, exact in sorted(comparisons):
            expected = (values[parent] if exact else parent_values)[label, unit]
            total = sum(value(child, axis, label, unit, exact) for child in children)
            status = '一致' if expected == total else '不一致'
            if status == '不一致' and not exact and total == 0 and (rounded := coarser_sum(children, axis, label, unit)):
                coarse, coarse_total = rounded
                total = coarse_total * SCALE[coarse] // SCALE[unit]
                if abs(expected * SCALE[unit] - coarse_total * SCALE[coarse]) * 2 <= len(children) * SCALE[coarse]:
                    status = ROUNDED
            if status == '不一致' and label in UNDISTRIBUTED_PHASES:
                carried = sum(v for (header, u), v in values[parent].items()
                              if u == unit and '繰越事業費' in header)
                if carried and expected - total == carried:
                    status = '繰越事業費の未配当'
            if status == '不一致' and label == '不用額':
                carried = sum(v for (header, u), v in values[parent].items() if u == unit and '翌年度繰越額' in header)
                if carried and total - expected == carried:
                    status = '繰越額を含む不用額'
            results.append({'parent_node_key': parent, 'axis_header': axis, 'header_path': label,
                            'unit_text': unit, 'children': len(children), 'parent_amount': expected,
                            'child_sum': total, 'difference': total - expected, 'status': status})

    used = set()
    for index, entry in enumerate(declared or ()):
        if entry.get('excerpt'):
            for result in results:
                if (result['status'] == '不一致' and result['axis_header'] == entry['axis']
                        and 0 <= result['child_sum'] < result['parent_amount']):
                    result['status'] = '抜粋'
                    result['basis'] = entry['basis']
            used.add(index)
            continue
        for result in results:
            node = by_key[result['parent_node_key']]
            if (result['status'] == '不一致' and result['axis_header'] == entry['axis']
                    and node['physical_page'] == entry['page']
                    and node.get('code_text') == entry['parent'].get('code')
                    and node.get('name_text') == entry['parent']['name']
                    and result['parent_amount'] == entry['printed']
                    and result['child_sum'] == entry['children_sum']):
                result['status'] = '宣言済みのずれ'
                result['basis'] = entry['basis']
                used.add(index)
    for index, entry in enumerate(declared or ()):
        if index not in used:
            issues.append(f'宣言したずれが現れない: p{entry["page"]} {entry["parent"]["name"]} '
                          f'{entry["printed"]} / {entry["children_sum"]}')
    counts = dict(Counter(r['status'] for r in results))
    return {'passed': not issues and not counts.get('不一致'), 'counts': counts,
            'issues': sorted(set(issues)), 'results': results}
