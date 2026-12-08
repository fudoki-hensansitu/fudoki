def depth(item, initial, order, opened, anchors, prepared):
    if item.code is not None:
        return 1
    return 2 if any(o is not None for o in opened[:1]) else 1


def prepare(all_items, levels, depth_of):
    return None
