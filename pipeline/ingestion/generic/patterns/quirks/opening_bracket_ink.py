SCOPE = 'axis'
OPTIONS = {'const': True}


def shift(items: list) -> None:
    for item in items:
        first = item.lines[0][0] if item.lines and item.lines[0] else None
        if item.code is None and first is not None and first.text[:1] in '(（「『【〔':
            item.indent -= (first.y1 - first.y0) / 2
