from __future__ import annotations

from collections import Counter, defaultdict
import re

from ingestion.lib.text_checks import Char, PageChars, _lines, normalized

LETTER = re.compile(r'[ぁ-んァ-ヴー一-龥々]')
WORDS = ('委託料', '使用料及び賃借料', '負担金補助及び交付金', '償還金利子及び割引料', '工事請負費', '備品購入費',
         '公有財産購入費', '補償補填及び賠償金', '投資及び出資金', '事業費', '管理費', '運営費', '整備費', '補助金', '負担金', '交付金')
CELL_GAP = 1.6
LINE_GAP = 2.4
INITIAL_SHARE = .05


def _cells(line: list[Char]) -> list[list[Char]]:
    cells: list[list[Char]] = []
    for char in line:
        if cells and char.x - cells[-1][-1].x <= CELL_GAP * max(char.height, char.width, 4.):
            cells[-1].append(char)
        else:
            cells.append([char])
    return cells


class Vocabulary:
    def __init__(self, names):
        self.inner: Counter[str] = Counter()
        self.initial: Counter[str] = Counter()
        self.joined: Counter[str] = Counter()
        for name in {*names, *WORDS}:
            self.initial[name[:2]] += 1
            for size in (2, 3):
                self.joined.update({name[at:at + size] for at in range(len(name) - size + 1)})
            self.inner.update({name[at:at + 2] for at in range(1, len(name) - 1)})

    def continues(self, before: str, after: str) -> bool:
        if not (LETTER.fullmatch(before[-1:]) and LETTER.fullmatch(after[:1])):
            return False
        if not LETTER.fullmatch(after[1:2]):
            return self.joined[before[-1] + after[0]] > 1
        head = after[:2]
        return (self.joined[before[-1] + head] > 0 and self.inner[head] >= 3
                and self.initial[head] <= 1 + INITIAL_SHARE * self.inner[head])


def _holds(box: tuple, cell: list[Char]) -> bool:
    x, y = cell[0].x, cell[0].y
    return box[0] - 1 <= x <= box[2] + 1 and box[1] - 1 <= y <= box[3] + 1


def _leaves_without_amount(nodes: list[dict], amounts: list[dict]) -> set[str]:
    owned = {a['node_key'] for a in amounts} | {n.get('parent_node_key') for n in nodes}
    return {n['node_key'] for n in nodes if n['node_key'] not in owned and n.get('axis_header') != '注記'}


def lone_names(nodes: list[dict], amounts: list[dict]) -> list[dict]:
    lone = _leaves_without_amount(nodes, amounts)
    priced = {a['node_key'] for a in amounts}
    rows = defaultdict(list)
    for node in nodes:
        if node.get('x0') is not None and node.get('physical_page') is not None and node.get('axis_header') != '注記':
            rows[node['physical_page'], node['axis_header']].append(node)
    found = []
    for (page, _), column in rows.items():
        column.sort(key=lambda n: (n['y0'], n['x0']))
        for index, node in enumerate(column):
            if node['node_key'] not in lone:
                continue
            after = column[index + 1] if index + 1 < len(column) else None
            below = (after is not None and not normalized(after.get('code_text')) and after['node_key'] in priced
                     and 0 < after['y0'] - node['y1'] + (node['y1'] - node['y0']) <= 3 * (node['y1'] - node['y0'])
                     and after['x0'] >= node['x0'] - 3)
            found.append({'page': page, 'y': round(node['y0'], 1), 'axis': node['axis_header'], 'level': node.get('level_header'),
                          'name': normalized(node.get('code_text')) + normalized(node.get('name_text')),
                          'next': normalized(after.get('name_text')) if after is not None and below else None})
    return found


def cut_names(chars: list[Char], nodes: list[dict], amounts: list[dict]) -> list[dict]:
    placed = [n for n in nodes if n.get('x0') is not None and n.get('physical_page') is not None and n.get('axis_header') != '注記']
    vocabulary = Vocabulary({normalized(n.get('name_text')) for n in placed} - {''})
    printed: dict[int, dict[tuple, Char]] = defaultdict(dict)
    for char in chars:
        printed[char.page].setdefault((round(char.x), round(char.y), char.char), char)
    cells = {page: [cell for line in _lines(PageChars(found.values())) for cell in _cells(line)] for page, found in printed.items()}
    lone = _leaves_without_amount(nodes, amounts)
    boxes = defaultdict(list)
    for item in [*nodes, *amounts]:
        if item.get('x0') is not None and item.get('physical_page') is not None:
            boxes[item['physical_page']].append(((item['x0'], item['y0'], item['x1'], item['y1']), item))
    found = []
    for node in placed:
        name = normalized(node.get('name_text'))
        page = node['physical_page']
        box = (node['x0'], node['y0'], node['x1'], node['y1'])
        own = [cell for cell in cells.get(page, ()) if _holds(box, cell)]
        if not name or not own:
            continue
        height = max(own[0][0].height, 4.)
        top, bottom = min(own, key=lambda cell: cell[0].y), max(own, key=lambda cell: cell[0].y)
        above = [cell for cell in cells[page] if .5 * height < top[0].y - cell[0].y <= LINE_GAP * height
                 and cell[0].x <= box[0] + 2 * height and cell[-1].x >= box[0] and not _holds(box, cell)]
        below = [cell for cell in cells[page] if .5 * height < cell[0].y - bottom[0].y <= LINE_GAP * height
                 and box[0] - 2 * height <= cell[0].x <= box[0] + 6 * height]
        if above and not normalized(node.get('code_text')):
            cell = max(above, key=lambda c: c[0].y)
            text = ''.join(c.char for c in cell)
            holder = next((item for held, item in boxes[page] if item is not node and _holds(held, cell)), None)
            if vocabulary.continues(text, name):
                found.append({'kind': 'head', 'page': page, 'y': round(node['y0'], 1), 'above': text, 'name': name,
                              'read': holder is not None, 'lone': holder is not None and holder['node_key'] in lone})
        if below:
            cell = min(below, key=lambda c: c[0].y)
            text = ''.join(c.char for c in cell)
            if (vocabulary.continues(name, text) and name[-len(bottom):].endswith(bottom[-1].char)
                    and not any(_holds(held, cell) for held, _ in boxes[page])):
                found.append({'kind': 'tail', 'page': page, 'y': round(node['y0'], 1), 'name': name, 'below': text,
                              'read': False, 'lone': False})
    return found
