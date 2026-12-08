SCOPE = 'axis'
OPTIONS = {'const': True}


def continues(previous, label, money, code) -> bool:
    return (previous is not None and code is None and bool(label) and bool(money)
            and previous.code is not None and not previous.amounts and bool(previous.lines)
            and previous.indent - 3 <= label[0].x0 <= previous.indent + 2 * (label[0].y1 - label[0].y0))
