from __future__ import annotations
from ingestion.generic.patterns import document_quirk
from ingestion.generic.tree import Item, shape_of
from ingestion.generic.patterns.breakdown.numbering import number_span, nearest_position, circled_continuation, same_position


def shape_depth(item: Item, indent_depth: int, order: list[str], open_items: list,
                anchors: dict[str, tuple[float, float, int]] | None = None) -> int:
    shape = shape_of(item)
    if shape is None:
        last = next((p for p in reversed(open_items) if p is not None), None)
        if last is not None and item.indent > last.indent + 2:
            return len(open_items) + 1
        if last is not None and abs(item.indent - last.indent) <= 2 and last.depth is not None \
                and document_quirk('sibling_depth') is not None:
            return last.depth
        return indent_depth
    if anchors is not None and item.lines and item.lines[0]:
        first = item.lines[0][0]
        number = number_span(first)
        seen = nearest_position(number, [(key, anchor) for key, anchor in anchors.items() if key.split('@')[0] == shape], first)
        if shape == 'number':
            circled = [(key, anchor) for key, anchor in anchors.items() if key.split('@')[0] == 'circled']
            seen = circled_continuation(number, anchors.get(seen), circled, first) or seen
        if seen is not None:
            shape = seen
        else:
            if any(key.split('@')[0] == shape for key in anchors):
                shape = f'{shape}@{len(anchors)}'
            anchors[shape] = number
    if shape not in order:
        order.append(shape)
    return order.index(shape) + 1



def depth(item, initial, order, opened, anchors, prepared):
    return shape_depth(item, initial, order, opened, anchors)


def prepare(all_items, levels, depth_of):
    return None
