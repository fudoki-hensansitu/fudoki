FIGURE = set('0123456789,.')
GAP = .3


def joins(left: str, right: str) -> float:
    return .8 if (left in FIGURE) == (right in FIGURE) else GAP
