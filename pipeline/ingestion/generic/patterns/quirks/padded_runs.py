SCOPE = 'document'
OPTIONS = {'const': True}


def inside(word, inside: list, width: float) -> list:
    inner = [x for x in inside if x - word.x0 >= 1.5 * width and word.x1 - x >= 1.5 * width]
    return inner if len(inner) == len(inside) - 1 else inside
