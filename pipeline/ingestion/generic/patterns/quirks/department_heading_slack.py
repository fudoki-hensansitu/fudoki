SCOPE = 'document'
OPTIONS = {'const': True}


def slack(first) -> float:
    return max(3, (first.y1 - first.y0) / 2)
