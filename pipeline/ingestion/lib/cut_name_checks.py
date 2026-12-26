from __future__ import annotations

from collections import defaultdict

from ingestion.generic.layout import normalize
from ingestion.generic.tree import SETSU_NAME


def check_names(document: dict, conversion: dict, tables) -> list[str]:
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


def _above(rows: list[dict], node: dict) -> dict | None:
    height = node['y1'] - node['y0']
    near = [row for row in rows if -.5 * height < node['y0'] - row['y1'] <= height
            and row['x0'] <= node['x0'] + 3 and row['x1'] > node['x0']]
    return max(near, key=lambda row: (row['y1'], row['x0']), default=None)
