SCOPE = 'axis'
OPTIONS = {'const': True}
KIND = '内訳'


def listed(item) -> bool:
    return item.role == 'node' and item.code is None and bool(item.amounts)
