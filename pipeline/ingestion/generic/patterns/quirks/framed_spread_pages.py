SCOPE = 'document'
OPTIONS = {'const': True}

TOLERANCE = 1.5


def matches(left: list[float], right: list[float]) -> bool:
    return abs(left[0] - right[0]) <= TOLERANCE and abs(left[-1] - right[-1]) <= TOLERANCE
