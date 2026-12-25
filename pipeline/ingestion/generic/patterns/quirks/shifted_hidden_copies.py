from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import Counter
from pathlib import Path

from ingestion.lib import page_image

SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {
    'type': 'object', 'additionalProperties': False, 'required': ['reason'], 'minProperties': 2,
    'properties': {'reason': {'type': 'string', 'minLength': 1},
                   'reach': {'type': 'array', 'minItems': 2, 'maxItems': 2, 'items': {'type': 'number', 'exclusiveMinimum': 0}},
                   'pages': {
        'type': 'object', 'minProperties': 1, 'propertyNames': {'pattern': '^[1-9][0-9]*$'},
        'additionalProperties': {'type': 'object', 'additionalProperties': False, 'minProperties': 1, 'properties': {
            side: {'type': 'array', 'minItems': 1, 'items': {'type': 'array', 'minItems': 2, 'maxItems': 2,
                                                             'items': {'type': 'number'}}}
            for side in ('hide', 'show')}}}}}]}

PLACE = .6
REACH = (60, 200)
SPREAD = .6
HAIR = 3.
LEVEL = 1.
LEAST = 20
INK = .06
GAP = .15
FIGURE = set('0123456789,△▲')
RUN = 10.
TWICE = 6
WHOLE = .8
BLANK = .03
DRIFT = 5.


def render(pdf: Path, number: int):
    return page_image.render(pdf, number, cropped=False)


CORNER = .2


def hide(pdf: Path, number: int, width: float, glyphs: list, image=None) -> list:
    from ingestion.generic.patterns import document_quirk
    selected = document_quirk('shifted_hidden_copies')
    settings = selected.value if selected and isinstance(selected.value, dict) else {}
    reach = tuple(settings.get('reach', REACH))
    if reach[0] >= reach[1]:
        raise ValueError(f'shifted_hidden_copies: reach must run from near to far: {list(reach)}')
    glyphs = _hide(pdf, number, width, glyphs, image, reach, 'reach' in settings)
    declared = settings.get('pages', {}).get(str(number))
    if not declared:
        return glyphs
    def at(corners: list) -> set:
        found = {index for index, (box, char, _) in enumerate(glyphs) for x, y in corners
                 if not char.isspace() and abs(box[0] - x) < CORNER and abs(box[1] - y) < CORNER}
        if len(found) != len(corners):
            raise ValueError(f'shifted_hidden_copies: p{number} の宣言の字 {corners} が {len(found)} 字にしか当たらない')
        return found
    hidden, shown = at(declared.get('hide', [])), at(declared.get('show', []))
    return [(box, char, False if index in hidden else True if index in shown else visible)
            for index, (box, char, visible) in enumerate(glyphs)]


def _hide(pdf: Path, number: int, width: float, glyphs: list, image=None, reach: tuple = REACH,
          declared: bool = False) -> list:
    by_line: dict[str, list[int]] = {}
    for index, (box, char, visible) in enumerate(glyphs):
        if not char.isspace():
            by_line.setdefault(char, []).append(index)
    level_with = {}
    for members in by_line.values():
        ordered = sorted((glyphs[b][0][1], place) for place, b in enumerate(members))
        heights = [y for y, _ in ordered]
        for a in members:
            y = glyphs[a][0][1]
            near = ordered[bisect_left(heights, y - LEVEL):bisect_right(heights, y + LEVEL)]
            level_with[a] = [members[place] for place in sorted(place for _, place in near)]
    doubled = set()
    for members in by_line.values():
        for a in members:
            for b in level_with[a]:
                dx = glyphs[b][0][0] - glyphs[a][0][0]
                if glyphs[a][2] and glyphs[b][2] and a not in doubled and b not in doubled and a != b \
                        and (0 < dx < HAIR or (dx == 0 and a < b)) and abs(glyphs[b][0][1] - glyphs[a][0][1]) < LEVEL:
                    doubled.add(b)
    doubled |= twice(glyphs)
    if doubled:
        glyphs = [(box, char, False) if index in doubled else (box, char, visible)
                  for index, (box, char, visible) in enumerate(glyphs)]
    distances = Counter()
    for members in by_line.values():
        for a in members:
            for b in level_with[a]:
                gap = glyphs[b][0][0] - glyphs[a][0][0]
                if reach[0] < gap < reach[1] and abs(glyphs[b][0][1] - glyphs[a][0][1]) < PLACE \
                        and (not declared or glyphs[a][2] != glyphs[b][2]):
                    distances[round(gap, 1)] += 1
    if not distances or distances.most_common(1)[0][1] < LEAST:
        return glyphs
    shift = distances.most_common(1)[0][0]
    pairs = []
    for members in by_line.values():
        for a in members:
            for b in level_with[a]:
                if abs(glyphs[b][0][0] - glyphs[a][0][0] - shift) < SPREAD and abs(glyphs[b][0][1] - glyphs[a][0][1]) < PLACE:
                    pairs.append((a, b))
    if not pairs:
        return glyphs
    image = render(pdf, number) if image is None else image
    scale = image.shape[1] / width

    def ink(box) -> float:
        region = image[int(box[1] * scale):int(box[3] * scale) + 1, int(box[0] * scale):int(box[2] * scale) + 1]
        return float((region < 160).mean()) if region.size else 0.
    def blank(box) -> bool:
        return ink(box) < BLANK
    twin = {b: a for a, b in pairs}
    unprinted = set()
    for run in runs([i for i, (box, char, visible) in enumerate(glyphs) if visible and not char.isspace()], glyphs):
        white = [i for i in run if blank(glyphs[i][0])]
        if len(white) < TWICE:
            continue
        if len(white) >= WHOLE * len(run):
            unprinted.update(run)
            continue
        copy = set(white)
        for at, index in enumerate(run):
            if index in copy:
                continue
            beside = {run[j] for j in (at - 1, at + 1) if 0 <= j < len(run)}
            if beside & copy and index in twin and not blank(glyphs[twin[index]][0]):
                copy.add(index)
        unprinted.update(copy)
    glyphs = [(box, char, False) if index in unprinted else (box, char, visible)
              for index, (box, char, visible) in enumerate(glyphs)]
    votes = {False: Counter(), True: Counter()}
    for a, b in pairs:
        if glyphs[a][2] != glyphs[b][2]:
            votes[glyphs[a][0][0] > width / 2]['first' if glyphs[a][2] else 'second'] += 1
            continue
        difference = ink(glyphs[a][0]) - ink(glyphs[b][0])
        if abs(difference) > INK:
            votes[glyphs[a][0][0] > width / 2]['first' if difference > 0 else 'second'] += 1
    hidden, kept = set(), set()
    for a, b in pairs:
        if glyphs[a][2] != glyphs[b][2]:
            kept.add(a if glyphs[a][2] else b)
            continue
        vote = votes[glyphs[a][0][0] > width / 2]
        if vote['first'] > 2 * vote['second']:
            hidden.add(b)
        elif vote['second'] > 2 * vote['first']:
            hidden.add(a)
    hidden = {i for i in hidden - kept if glyphs[i][2]}
    return [(box, char, False) if index in hidden else (box, char, visible)
            for index, (box, char, visible) in enumerate(glyphs)]


def runs(indexes: list[int], glyphs: list) -> list[list[int]]:
    centre = lambda i: (glyphs[i][0][1] + glyphs[i][0][3]) / 2
    lines: list[list[int]] = []
    for index in sorted(indexes, key=centre):
        if lines and centre(index) - centre(lines[-1][0]) < LEVEL * 2:
            lines[-1].append(index)
        else:
            lines.append([index])
    found: list[list[int]] = []
    for line in lines:
        for index in sorted(line, key=lambda i: glyphs[i][0][0]):
            if found and found[-1][0] in line and glyphs[index][0][0] - glyphs[found[-1][-1]][0][2] < RUN:
                found[-1].append(index)
            else:
                found.append([index])
    return found


def twice(glyphs: list) -> set:
    lines: list[list[int]] = []
    for i in sorted((i for i, (_, char, visible) in enumerate(glyphs) if visible and not char.isspace()),
                    key=lambda i: glyphs[i][0][1]):
        if lines and glyphs[i][0][1] - glyphs[lines[-1][-1]][0][1] < LEVEL:
            lines[-1].append(i)
        else:
            lines.append([i])
    hidden = set()
    for line in lines:
        line.sort(key=lambda i: (glyphs[i][0][0], i))
        runs, run = [], [line[0]]
        for a, b in zip(line, line[1:]):
            if glyphs[b][0][0] - glyphs[a][0][2] > RUN:
                runs.append(run)
                run = []
            run.append(b)
        runs.append(run)
        for run in runs:
            if len(run) < TWICE or all(glyphs[i][1] in FIGURE for i in run):
                continue
            waiting, copies = [], []
            for i in run:
                box, char = glyphs[i][0], glyphs[i][1]
                first = waiting[0] if waiting else None
                if first is not None and glyphs[first][1] == char and 0 <= box[0] - glyphs[first][0][0] < DRIFT * (box[3] - box[1]):
                    waiting.pop(0)
                    copies.append(i)
                else:
                    waiting.append(i)
            if not waiting:
                hidden.update(copies)
                left, right = glyphs[run[0]][0][0], max(glyphs[i][0][2] for i in run)
                top, bottom = min(glyphs[i][0][1] for i in run), max(glyphs[i][0][3] for i in run)
                taken = set(run)
                marks: dict[str, list[int]] = {}
                for i, (box, char, visible) in enumerate(glyphs):
                    if visible and i not in taken and not char.isalnum() and char not in FIGURE and not char.isspace() \
                            and left <= box[0] < right \
                            and box[1] < bottom and top < box[3]:
                        marks.setdefault(char, []).append(i)
                for same in marks.values():
                    hidden.update(sorted(same, key=lambda i: glyphs[i][0][0])[1:])
    return hidden


def rules(pdf: Path, number: int, width: float, image=None) -> list:
    import pdfplumber
    from ingestion.generic.observe import Rule, merge_rules
    image = render(pdf, number) if image is None else image
    scale = image.shape[1] / width
    found = []
    with pdfplumber.open(pdf) as document:
        page = document.pages[number - 1]
        for rect in page.rects:
            x0, x1, y0, y1 = rect['x0'], rect['x1'], rect['top'], rect['bottom']
            if not (min(x1 - x0, y1 - y0) < 2 and max(x1 - x0, y1 - y0) > 3):
                continue
            region = image[max(int(y0 * scale) - 1, 0):int(y1 * scale) + 2, max(int(x0 * scale) - 1, 0):int(x1 * scale) + 2]
            along = x1 - x0 > y1 - y0
            if region.size and float((region.min(axis=0 if along else 1) < 128).mean()) > .9:
                found.append(Rule((x0 + x1) / 2, y0, (x0 + x1) / 2, y1) if not along else Rule(x0, (y0 + y1) / 2, x1, (y0 + y1) / 2))
        page.close()
    return merge_rules(found)


def joins(left: str, right: str) -> float:
    return .8 if (left in FIGURE) == (right in FIGURE) else GAP


TOUCH = 1.


def rejoin(words: list) -> list:
    from ingestion.generic.observe import Word
    marks = [w for w in words if w.text == '、']
    rest = [w for w in words if w.text != '、']
    for mark in marks:
        left = next((w for w in rest if -TOUCH < mark.x0 - w.x1 < 2 * TOUCH and w.y0 < mark.y1 and mark.y0 < w.y1), None)
        right = next((w for w in rest if -TOUCH < w.x0 - mark.x1 < w.y1 - w.y0 and w.y0 < mark.y1 and mark.y0 < w.y1), None)
        if left is None and right is None:
            rest.append(mark)
            continue
        parts = [w for w in (left, mark, right) if w is not None]
        for w in (left, right):
            if w is not None:
                rest.remove(w)
        line = left or right
        rest.append(Word(''.join(w.text for w in parts), parts[0].x0, line.y0, parts[-1].x1, line.y1))
    return rest
