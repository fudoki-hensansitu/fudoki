SCOPE = 'axis'
OPTIONS = {'type': 'integer', 'minimum': 1}


def shift(item, note: bool, value: int, column_money: bool = False) -> int:
    return value if item.role == 'node' and item.code is None and not note and (item.amounts or column_money) else 0
