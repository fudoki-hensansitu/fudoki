SCOPE = 'axis'
OPTIONS = {'type': 'string', 'minLength': 1}


def nest(nodes: list[dict], placed: list, axis: str, under: str) -> None:
    from ingestion.generic.tree import _cell
    by_key = {n['node_key']: n for n in nodes}
    hosts = [i for i in placed if i.group.axis == under and i.role == 'node' and i.group.bands]
    for item in placed:
        if item.group.axis != axis or item.parent is None or not item.parent.group.subject:
            continue
        band = lambda host: host.group.bands[0]
        found = [h for h in hosts if h.parent is item.parent and h.page == item.page
                 and _cell(band(h), item.anchor) == _cell(band(h), h.anchor)]
        if not found and not any(h.parent is item.parent and h.page == item.page and h.anchor < item.anchor
                                 for h in hosts):
            before = [h for h in hosts if h.parent is item.parent and h.page == item.page - 1]
            if not before and not any(h.page == item.page - 1 for h in hosts):
                before = [h for h in hosts if h.parent is item.parent and h.page == item.page - 2]
            found = [max(before, key=lambda h: h.anchor)] if before else []
        if len(found) != 1:
            continue
        item.parent = found[0]
        by_key[item.key]['parent_node_key'] = found[0].key
