SCOPE = 'document'
OPTIONS = {'const': True}


def shift(items: list, group, priced: set, bracketed) -> None:
    deepest = len(group.bands) - 1
    for item in items:
        if item.code is None and item.level == deepest and deepest > 0 and id(item) in priced and not bracketed(item):
            item.level = deepest - 1
