SCOPE = 'axis'
OPTIONS = {'const': True}

EDGE = 3.


def move(items: list) -> None:
    right = lambda run: max(g.x1 for g in run[1])
    edges: dict[int, list[float]] = {}
    for item in items:
        if item.role == 'node' and item.amounts:
            edges.setdefault(item.page, []).extend(right(run) for run in item.amounts)
    for index, item in enumerate(items):
        if item.role != 'node' or item.amounts:
            continue
        for after in items[index + 1:]:
            if after.role != 'annotation' or after.page != item.page:
                break
            found = [run for run in after.amounts if any(abs(right(run) - edge) <= EDGE for edge in edges.get(item.page, []))]
            if found:
                after.amounts.remove(found[-1])
                item.amounts.append(found[-1])
                break
