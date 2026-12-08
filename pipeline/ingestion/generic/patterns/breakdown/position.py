from __future__ import annotations
from collections import defaultdict
from ingestion.generic.tree import shape_of
from ingestion.generic.patterns.breakdown.numbering import number_span, nearest_position, circled_continuation


def position_levels(all_items, levels: dict[str, list[float]], depth_of) -> tuple[dict, dict]:
    starts: dict[str, dict[tuple, float]] = defaultdict(dict)
    numbers: dict[str, dict[tuple, tuple[float, float, int]]] = defaultdict(dict)
    keys: dict[int, tuple] = {}
    for _, ordered, found in all_items:
        for group in ordered:
            if group.subject or not levels.get(group.axis):
                continue
            for item in found[id(group)]:
                if item.role not in ('node', 'note') or not item.lines or not item.lines[0]:
                    continue
                first = item.lines[0][0]
                shape = shape_of(item)
                if shape is None:
                    key = ('plain', depth_of(item))
                    starts[group.axis].setdefault(key, levels[group.axis][key[1] - 1])
                else:
                    number = number_span(first)
                    number = (number[0] - item.shift, number[1] - item.shift, number[2])
                    if group.numbers_right is not None:
                        number = group.numbers_right.module.span(number)
                    key = nearest_position(number, [(k, numbers[group.axis][k]) for k in starts[group.axis] if k[0] == shape], first)
                    if shape == 'number':
                        circled = [(k, numbers[group.axis][k]) for k in starts[group.axis] if k[0] == 'circled']
                        key = circled_continuation(number, numbers[group.axis].get(key), circled, first) or key
                    if key is None:
                        key = (shape, len(starts[group.axis]))
                        starts[group.axis][key], numbers[group.axis][key] = number[0], number
                keys[id(item)] = key
    ranks = {axis: {key: rank for rank, key in enumerate(
        sorted(found, key=lambda k: (round(found[k] / 3), list(found).index(k))))} for axis, found in starts.items()}
    return ranks, keys



def depth(item, initial, order, opened, anchors, prepared):
    ranks, keys = prepared
    return ranks[item.group.axis][keys[id(item)]] + 1 if id(item) in keys else initial


def prepare(all_items, levels, depth_of):
    return position_levels(all_items, levels, depth_of)
