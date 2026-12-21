SCOPE = 'axis'
OPTIONS = {'type': 'number', 'exclusiveMinimum': 0}
KIND = '積算'


def note(item, numbered_x: float | None, column_amount: bool, gap: float) -> bool:
    return (numbered_x is not None and not item.amounts and not column_amount
            and item.lines[0][0].x0 - numbered_x > gap)
