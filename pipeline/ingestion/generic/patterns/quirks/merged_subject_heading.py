SCOPE = 'document'
OPTIONS = {'const': True}

NARROW = 15.0


def one_heading(bands: list) -> bool:
    if len(bands) != 2 or not bands[0].header or not bands[1].header or bands[0].x1 - bands[0].x0 > NARROW:
        return False
    first, second = tuple(bands[0].header), tuple(bands[1].header)
    return first == second or (first[:-1] == second[:-1] and (first[-1], second[-1]) == ('項', '目'))
