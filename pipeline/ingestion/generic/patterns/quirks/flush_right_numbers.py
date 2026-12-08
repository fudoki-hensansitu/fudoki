SCOPE = 'axis'
OPTIONS = {'const': True}


def name_start(label) -> float | None:
    first = label[0]
    digits = len(first.text) - len(first.text.lstrip('0123456789'))
    if not digits:
        return None
    height = first.y1 - first.y0
    tight = digits == len(first.text) and first.x1 - first.x0 <= .75 * digits * height
    end = first.x1 if tight else first.x0 + digits * height / 2
    return end + height
