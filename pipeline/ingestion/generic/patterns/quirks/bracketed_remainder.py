SCOPE = 'axis'
OPTIONS = {'const': True}


def slack(line) -> float:
    return max(3, (line[0].y1 - line[0].y0) / 2 + .5)


def parts_slack(line) -> float:
    return max(3, (line[0].y1 - line[0].y0) * .6 + .5)


def overflows(previous, label, money, code, bracketed: bool, limit: float | None, left_slack: float) -> bool:
    return (previous is not None and code is None and bool(label) and bool(money) and bracketed
            and previous.code is not None and not previous.amounts and limit is not None
            and label[0].x0 >= previous.lines[0][0].x0 - left_slack
            and max(g.x1 for g in previous.lines[-1]) + (label[-1].x1 - label[0].x0) > limit)
