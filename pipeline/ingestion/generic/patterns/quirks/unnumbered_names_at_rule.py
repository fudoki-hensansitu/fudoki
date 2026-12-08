SCOPE = 'document'
OPTIONS = {'const': True}

SLACK = 1.0


def level(x0: float, bands: list, found: int | None, size: float = 0.0) -> int | None:
    if not found:
        return found
    return found - 1 if -SLACK <= x0 - bands[found - 1].x1 <= max(SLACK, size / 2) else found
