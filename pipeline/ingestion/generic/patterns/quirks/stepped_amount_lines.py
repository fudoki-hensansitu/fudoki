SCOPE = 'document'
OPTIONS = {'const': True}
STEP = 3.0


def deeper(item, above, end: float, above_end: float) -> bool:
    return above_end - end >= STEP and item.indent - above.indent >= STEP
