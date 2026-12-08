SCOPE = 'document'
OPTIONS = {'const': True}


def box(bbox: list, lost: str) -> list:
    x0, y0, x1, y1 = bbox
    return [x0 - len(lost) * (y1 - y0), y0, x1, y1]
