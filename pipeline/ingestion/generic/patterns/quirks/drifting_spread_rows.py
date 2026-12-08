SCOPE = 'document'
OPTIONS = {'const': True}

DRIFT = 4.0


def matches(shorter: list[float], longer: list[float]) -> int:
    return sum(1 for x in shorter if any(abs(x - y) <= DRIFT for y in longer))
