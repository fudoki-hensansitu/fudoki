SCOPE = 'axis'
OPTIONS = {'const': True}


def beside(column_amounts: list, line: list) -> frozenset:
    return frozenset(id(a) for a in column_amounts or () if line and a.page == line[0].page
                     and a.y0 < (line[0].y0 + line[0].y1) / 2 < a.y1)
