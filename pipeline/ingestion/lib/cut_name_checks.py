from __future__ import annotations

import re
from collections import defaultdict
from statistics import median

from ingestion.generic.layout import normalize
from ingestion.generic.tree import ENDS_PAID, LONE_TAIL as TURNED_TAIL, SETSU_NAME, UNFINISHED, ends_above, full_starts, runs_on_below, wants_tail

NOT_A_TAIL = re.compile(r'(?:課|室|館|局|センター)$|[0-9,]+(?:人|名|所|戸|件|台)$|^(?:旅費|需用費|役務費|報償費|給料|報酬|繰越明許費|運搬費|耗品|品購入|[ァ-ヶー]{1,2})$|^(?:特定財源|本年度|前年度|継続$|予備$|新規$|拡充$|参照)')
LONE_TAIL = re.compile(r'(?:料|金|費|工事|事業)$')


def check_names(document: dict, conversion: dict, tables, dropped: list[dict] = ()) -> list[str]:
    origins = {item['sha256'] for item in conversion['inputs']}
    whole = {(entry['page'], entry['name']) for item in document['conversions']
             if origins & {source['sha256'] for source in item['inputs']} for entry in item.get('whole_names', ())}
    found = {(cut['page'], cut['name']): cut['next'] for cut in (*overrun_names(tables.nodes, tables.amounts, dropped),
                                                                 *turned_names(tables.nodes, dropped),
                                                                 *cut_names(tables.nodes, tables.amounts))}
    problems = []
    if cut := sorted((*place, following) for place, following in found.items() if place not in whole):
        problems.append(f'{len(cut)} names are cut from the line below them; read the print, then join '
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


def _continues(name: str, shown: str) -> bool:
    if len(shown) == 1 and not name.endswith(shown):
        return LONE_TAIL.search(name + shown) is not None
    if len(shown) <= 3 and ENDS_PAID.search(name) and LONE_TAIL.search(shown) is None:
        return False
    return (runs_on_below(name, shown) and NOT_A_TAIL.search(shown) is None
            and shown not in name)


def overrun_names(nodes: list[dict], amounts: list[dict], dropped: list[dict]) -> list[dict]:
    priced = {amount['node_key'] for amount in amounts}
    parents = {node.get('parent_node_key') for node in nodes}
    placed = [node for node in nodes if node.get('x0') is not None and node.get('physical_page') is not None and node['axis_header'] != '注記']
    column = lambda node: (node['axis_header'], node.get('level_header'), node['physical_page'] % 2)
    ends = defaultdict(float)
    for node in placed:
        if node['node_key'] in priced:
            ends[column(node)] = max(ends[column(node)], node['x1'])
    starts = defaultdict(list)
    for node in placed:
        if node['node_key'] in priced:
            starts[column(node)].append((node['x0'], node['x1'], node.get('name_text') or ''))
    starts = {key: full_starts(rows) for key, rows in starts.items()}
    narrow = lambda node: end_of(node) < ends[column(node)] - (node['y1'] - node['y0'])
    end_of = lambda node: next((end for x0, end in starts[column(node)] if abs(x0 - node['x0']) <= 1.5), ends[column(node)])
    lines = defaultdict(list)
    for line in dropped:
        lines[line['page']].append((line, normalize(line['text'])))
    for node in placed:
        if node['node_key'] not in priced and node['node_key'] not in parents and not normalize(node.get('code_text') or ''):
            lines[node['physical_page']].append((node, normalize(node.get('name_text') or '')))
    every = lambda node, line: _prices_each_line([other['x0'] for other in placed if other['node_key'] in priced and column(other) == column(node)],
                                                 [other['x0'] for page, others in lines.items() if page % 2 == node['physical_page'] % 2
                                                  for other, _ in others], node, line)
    size = {column(node): None for node in placed}
    for key in size:
        size[key] = median(node['y1'] - node['y0'] for node in placed if column(node) == key)
    found = []
    for node in placed:
        name, height = normalize(node.get('name_text') or ''), min(node['y1'] - node['y0'], 1.4 * size[column(node)])
        tall = node['y1'] - node['y0'] > 1.6 * size[column(node)]
        if node['node_key'] not in priced or not name or not tall and node['y1'] - node['y0'] > node['x1'] - node['x0']:
            continue
        reaches = UNFINISHED.search(name) is not None or not tall and node['x1'] >= end_of(node) - 1.2 * height
        hanging = (2.9 if normalize(node.get('code_text') or '') else 2) * height
        for line, shown in lines[node['physical_page']]:
            below = 1.1 if len(shown) <= 5 and LONE_TAIL.search(shown) else .8
            if (not -.3 * height <= line['y0'] - node['y1'] <= below * height or not -3 <= line['x0'] - node['x0'] <= hanging
                    or line['x1'] > node['x1'] + height or not _continues(name, shown)):
                continue
            if reaches and not ends_above(name, shown, narrow(node)) or wants_tail(name, shown) and every(node, line):
                found.append({'page': node['physical_page'], 'name': normalize(node.get('code_text') or '') + name, 'next': shown})
                break
    return found


def turned_names(nodes: list[dict], dropped: list[dict]) -> list[dict]:
    placed = [node for node in nodes if node.get('x0') is not None and node.get('physical_page') is not None and node['axis_header'] != '注記']
    parents = {node.get('parent_node_key') for node in nodes}
    tails = [(line['page'], line, normalize(line['text'])) for line in dropped]
    tails += [(node['physical_page'], node, normalize(node.get('name_text') or '')) for node in placed
              if not normalize(node.get('code_text') or '') and node['node_key'] not in parents]
    columns = defaultdict(list)
    for node in placed:
        columns[node['axis_header']].append(node)
    found = []
    for page, line, shown in tails:
        if TURNED_TAIL.fullmatch(shown) is None:
            continue
        height = line['y1'] - line['y0']
        for rows in columns.values():
            others = [node for node in rows if node is not line]
            before = max((node for node in others if 0 < page - node['physical_page'] <= 2),
                         key=lambda node: (node['physical_page'], node['y0']), default=None)
            if (before is None or not -6 <= line['x0'] - before['x0'] <= 4 * height
                    or any(node['physical_page'] == page and node['y0'] < line['y0'] for node in others)):
                continue
            end = max(node['x1'] for node in others if node['physical_page'] % 2 == before['physical_page'] % 2 and abs(node['x0'] - before['x0']) <= 3)
            name = normalize(before.get('name_text') or '')
            if before['x1'] >= end - 1.5 * height and wants_tail(name, shown) and runs_on_below(name, shown):
                found.append({'page': before['physical_page'], 'name': normalize(before.get('code_text') or '') + name, 'next': shown})
    return found


def _prices_each_line(priced: list[float], unpriced: list[float], node: dict, line: dict) -> bool:
    if normalize(node.get('code_text') or '') or abs(line['x0'] - node['x0']) > 3:
        return False
    beside = lambda starts: sum(abs(x0 - node['x0']) <= 3 for x0 in starts)
    return beside(priced) >= 20 and beside(priced) >= 9 * beside(unpriced)


def _above(rows: list[dict], node: dict) -> dict | None:
    height = node['y1'] - node['y0']
    near = [row for row in rows if -.5 * height < node['y0'] - row['y1'] <= height
            and row['x0'] <= node['x0'] + 3 and row['x1'] > node['x0']]
    return max(near, key=lambda row: (row['y1'], row['x0']), default=None)
