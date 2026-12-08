SCOPE = 'document'
OPTIONS = {'const': True}


def wraps(previous, item) -> bool:
    return previous.lines[0][0].x1 <= item.indent <= previous.indent
