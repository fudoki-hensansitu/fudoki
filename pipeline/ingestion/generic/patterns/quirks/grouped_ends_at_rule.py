SCOPE = 'document'
OPTIONS = {'const': True}


def edge(share: float, crossing: list[float]) -> float:
    return min(crossing, key=lambda x: abs(x - share))
