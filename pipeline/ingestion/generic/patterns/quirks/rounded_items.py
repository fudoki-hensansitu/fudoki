SCOPE = 'document'
OPTIONS = {'const': True}


def close(total: int, items_sum: int, items: int) -> bool:
    return 2 * abs(total - items_sum) < items + 1
