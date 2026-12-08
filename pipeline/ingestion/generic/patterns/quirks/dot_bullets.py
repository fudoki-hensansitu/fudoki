SCOPE = 'axis'
OPTIONS = {'const': True}

DOTS = ('・', '･')


def shift(item) -> None:
    if item.code is not None or not item.lines or not item.lines[0]:
        return
    first = item.lines[0][0]
    if first.text.startswith(DOTS):
        item.indent = first.x0 + (first.y1 - first.y0)
