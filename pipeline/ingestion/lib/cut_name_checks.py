from __future__ import annotations

from collections import defaultdict

from statistics import median

from ingestion.generic.layout import SUBJECT_LEVELS, normalize
from ingestion.generic.tree import SETSU_NAME, runs_on_below


def check_names(document: dict, conversion: dict, tables, dropped: list[dict] = ()) -> list[str]:
    origins = {item['sha256'] for item in conversion['inputs']}
    whole = {(entry['page'], entry['name']) for item in document['conversions']
             if origins & {source['sha256'] for source in item['inputs']} for entry in item.get('whole_names', ())}
    found = {(cut['page'], cut['name']): cut['next'] for cut in cut_names(tables.nodes, tables.amounts)}
    problems = []
    if cut := sorted((*place, following) for place, following in found.items() if place not in whole):
        problems.append(f'{len(cut)} names print no amount above an unnumbered row that has one; read the print, then join '
                        f'the rows, or declare whole_names if the name ends there: '
                        + '・'.join(f'{page}頁 「{name}」と「{following}」' for page, name, following in cut))
    if unused := sorted({(entry['page'], entry['name']) for entry in conversion.get('whole_names', ())} - found.keys()):
        problems.append(f'whole_names match no name that looks cut: {unused}')
    return problems


def cut_names(nodes: list[dict], amounts: list[dict]) -> list[dict]:
    priced = {amount['node_key'] for amount in amounts}
    children, pages, ends, levels = defaultdict(set), defaultdict(list), defaultdict(float), defaultdict(list)
    for node in nodes:
        children[node.get('parent_node_key')].add(node['node_key'])
        if node.get('x0') is None or node.get('physical_page') is None:
            continue
        pages[node['physical_page']].append(node)
        if normalize(node.get('code_text') or ''):
            levels[node['axis_header'], node.get('depth')].append(node['node_key'] in priced)
        if node['node_key'] in priced:
            ends[node['axis_header']] = max(ends[node['axis_header']], node['x1'])
    found = []
    for page, rows in pages.items():
        rows.sort(key=lambda node: node['y0'])
        for index, node in enumerate(rows):
            if node['node_key'] not in priced or normalize(node.get('code_text') or '') or node['axis_header'] == '注記':
                continue
            above = _above(rows[:index], node)
            if above is None or above['node_key'] in priced or children[above['node_key']] - {node['node_key']}:
                continue
            beside = levels[above['axis_header'], above.get('depth')]
            if children[above['node_key']] and 2 * sum(beside) <= len(beside):
                continue
            numbered = bool(normalize(above.get('code_text') or ''))
            if numbered and SETSU_NAME.fullmatch(normalize(above.get('name_text') or '')):
                continue
            height = min(node['y1'] - node['y0'], above['y1'] - above['y0'])
            if numbered or abs(above['x0'] - node['x0']) <= 3 and above['x1'] >= ends[node['axis_header']] - 2 * height:
                found.append({'page': page, 'y': round(above['y0'], 1), 'numbered': numbered,
                              'name': normalize(above.get('code_text') or '') + normalize(above.get('name_text') or ''),
                              'next': normalize(node.get('name_text') or '')})
    return found


def overrun_names(nodes: list[dict], amounts: list[dict], dropped: list[dict]) -> list[dict]:
    priced = {amount['node_key'] for amount in amounts}
    parents = {node.get('parent_node_key') for node in nodes}
    placed = [node for node in nodes if node.get('x0') is not None and node.get('physical_page') is not None and node['axis_header'] != '注記']
    column = lambda node: (node['axis_header'], node.get('level_header'), node['physical_page'] % 2)
    ends = defaultdict(float)
    for node in placed:
        if node['node_key'] in priced:
            ends[column(node)] = max(ends[column(node)], node['x1'])
    lines = defaultdict(list)
    for line in dropped:
        lines[line['page']].append((line, normalize(line['text'])))
    for node in placed:
        if node['node_key'] not in priced and node['node_key'] not in parents and not normalize(node.get('code_text') or ''):
            lines[node['physical_page']].append((node, normalize(node.get('name_text') or '')))
    size = {column(node): None for node in placed}
    for key in size:
        size[key] = median(node['y1'] - node['y0'] for node in placed if column(node) == key)
    found = []
    for node in placed:
        name, height = normalize(node.get('name_text') or ''), min(node['y1'] - node['y0'], 1.4 * size[column(node)])
        if (node['node_key'] not in priced or not name or node['y1'] - node['y0'] > 1.6 * size[column(node)] or node['x1'] < ends[column(node)] - 1.2 * height):
            continue
        for line, shown in lines[node['physical_page']]:
            if (-.3 * height <= line['y0'] - node['y1'] <= .8 * height and node['x0'] - 3 <= line['x0'] <= node['x0'] + 4 * height
                    and line['x1'] <= node['x1'] + height and runs_on_below(name, shown)):
                found.append({'page': node['physical_page'], 'name': normalize(node.get('code_text') or '') + name, 'next': shown})
                break
    return found


def misplaced_names(nodes: list[dict]) -> list[dict]:
    columns = defaultdict(list)
    for node in nodes:
        if (node.get('level_header') in SUBJECT_LEVELS and normalize(node.get('code_text') or '')
                and node.get('x0') is not None and node.get('physical_page') is not None):
            columns[node['level_header'], node['physical_page'] % 2].append(node)
    found = []
    for rows in columns.values():
        if len(rows) < 4:
            continue
        for node in rows:
            near = [other['x0'] for other in rows if other is not node and other['physical_page'] == node['physical_page']]
            start = median(near if len(near) > 1 else [other['x0'] for other in rows])
            height = median(other['y1'] - other['y0'] for other in rows)
            if node['x0'] < start - 1.5 * height:
                found.append({'page': node['physical_page'], 'name': normalize(node.get('code_text') or '') + normalize(node.get('name_text') or ''),
                              'x0': node['x0'], 'start': start})
    return found


def _above(rows: list[dict], node: dict) -> dict | None:
    height = node['y1'] - node['y0']
    near = [row for row in rows if -.5 * height < node['y0'] - row['y1'] <= height
            and row['x0'] <= node['x0'] + 3 and row['x1'] > node['x0']]
    return max(near, key=lambda row: (row['y1'], row['x0']), default=None)
