from ingestion.generic.patterns.breakdown.numbering import number_span
from ingestion.generic.patterns.breakdown.setsu_lines import _setsu
from ingestion.generic.patterns.breakdown.shape import shape_depth

SLACK = 5.0


def depth(item, initial, order, opened, anchors, prepared):
    if item.code is None or not (item.lines and item.lines[0]):
        return shape_depth(item, initial, order, opened, anchors)
    setsu = opened[0] if opened else None
    if setsu is None or setsu.code is None or not (setsu.lines and setsu.lines[0]):
        return 1
    if setsu.page != item.page:
        return 1 if _setsu(item.code, item.name) else 2
    return 2 if number_span(item.lines[0][0])[1] - number_span(setsu.lines[0][0])[1] >= SLACK else 1


def prepare(all_items, levels, depth_of):
    return None
