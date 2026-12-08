SCOPE = 'axis'
OPTIONS = {'const': True}


def runs_on(previous, first) -> bool:
    if not (previous.role == 'node' and previous.code is not None and previous.lines
            and first.code is None and not first.amounts and first.name and first.lines
            and 0 < first.page - previous.page <= 2):
        return False
    start = first.lines[0][0].x0 - first.lines[0][0].offset
    height = first.lines[0][0].y1 - first.lines[0][0].y0
    return abs(start - (previous.indent - previous.lines[0][0].offset)) <= height / 2
