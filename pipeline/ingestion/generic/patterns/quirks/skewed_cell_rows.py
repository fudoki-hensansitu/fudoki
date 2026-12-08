import numpy as np

SCOPE = 'document'
OPTIONS = {'const': True}

DRIFT = 2


def joined(cell: np.ndarray) -> np.ndarray:
    spread = cell.copy()
    for shift in range(1, DRIFT + 1):
        spread[shift:] |= cell[:-shift]
        spread[:-shift] |= cell[shift:]
    return np.all(spread, axis=1)


def pairs(vertical: list) -> list[tuple]:
    return [(left, right) for left in vertical
            if (right := next((r for r in vertical if r.position > left.position + 3
                               and max(left.start, r.start) < min(left.end, r.end)), None)) is not None]
