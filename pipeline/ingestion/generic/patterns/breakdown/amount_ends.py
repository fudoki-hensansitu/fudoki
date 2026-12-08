from collections import defaultdict

from ingestion.generic.patterns import document_quirk

GAP = 4.0


def _end(item) -> float | None:
    glyphs = item.amounts[0][1] if item.amounts else []
    return max(g.x1 - g.offset for g in glyphs) if glyphs else None


def prepare(all_items, levels, depth_of):
    ends: dict[str, list[float]] = defaultdict(list)
    for _, ordered, found in all_items:
        for group in ordered:
            if group.subject:
                continue
            ends[group.axis].extend(end for item in found[id(group)] if item.role == 'node' and (end := _end(item)) is not None)
    edges = {}
    for axis, values in ends.items():
        clusters: list[list[float]] = []
        for value in sorted(values, reverse=True):
            if clusters and clusters[-1][-1] - value <= GAP:
                clusters[-1].append(value)
            else:
                clusters.append([value])
        edges[axis] = [(min(c), max(c)) for c in clusters]
    return edges


def depth(item, initial, order, opened, anchors, prepared):
    end = _end(item)
    if end is None:
        return initial
    level = next((rank + 1 for rank, (low, high) in enumerate(prepared.get(item.group.axis, ())) if low <= end <= high), initial)
    if (stepped := document_quirk('stepped_amount_lines')) is not None and 1 <= level <= len(opened) \
            and (above := opened[level - 1]) is not None and (above_end := _end(above)) is not None \
            and stepped.module.deeper(item, above, end, above_end):
        level += 1
    if _bracketed(item):
        return level + 1
    department = opened[1] if len(opened) >= 2 else None
    return level + 1 if level >= 2 and department is not None and _bracketed(department) else level


def _bracketed(item) -> bool:
    shown = ''.join(g.text for g in item.amounts[0][1]).strip() if item.amounts else ''
    return shown[:1] in '(（' and shown[-1:] in ')）'
