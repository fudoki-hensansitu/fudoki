from collections import defaultdict

SCOPE = 'axis'
OPTIONS = {'oneOf': [{'const': True}, {
    'type': 'object', 'additionalProperties': False, 'required': ['line_reach'],
    'properties': {'line_reach': {'type': 'number', 'minimum': 1, 'maximum': 2}}}]}


def slack(label) -> float:
    return label[0].y1 - label[0].y0


def attach(entries: list[tuple], single: dict, skipped: set[int], value) -> None:
    reach = float(value['line_reach']) if isinstance(value, dict) else 1.0
    middle = lambda i: sum((g.y0 + g.y1) / 2 for g in entries[i][0]) / len(entries[i][0])
    numbered = [i for i, entry in enumerate(entries) if entry[2] is not None and entry[0]]
    attached: dict[int, list[int]] = defaultdict(list)
    for i, (label, money, code, _) in enumerate(entries):
        if code is not None or not label or money or i in single or i in skipped or not numbered:
            continue
        nearest = min(numbered, key=lambda n: abs(middle(n) - middle(i)))
        if abs(middle(nearest) - middle(i)) <= reach * (label[0].y1 - label[0].y0):
            attached[nearest].append(i)
    for number, lines_ in attached.items():
        members = tuple(sorted({*single.get(number, (number,)), *lines_}))
        single.update({i: members for i in members})
