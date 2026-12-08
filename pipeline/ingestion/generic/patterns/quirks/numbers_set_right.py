SCOPE = 'axis'
OPTIONS = {'const': True}


def span(number: tuple[float, float, int]) -> tuple[float, float, int]:
    start, end, digits = number
    return (end - (end - start) / digits, end, digits) if digits > 1 else number
