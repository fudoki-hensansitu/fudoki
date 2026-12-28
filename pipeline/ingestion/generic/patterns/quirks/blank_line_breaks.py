SCOPE = ('axis', 'document')
OPTIONS = {'const': True}


def apart(line: list, following: list) -> bool:
    return following[0].y0 - line[0].y1 > line[0].y1 - line[0].y0
