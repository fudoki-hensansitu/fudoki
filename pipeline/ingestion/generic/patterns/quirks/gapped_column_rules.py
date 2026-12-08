import numpy as np

SCOPE = 'document'
OPTIONS = {'const': True}

GAP = 2


def inked(strip: np.ndarray) -> bool:
    for column in strip.T:
        white = np.flatnonzero(np.diff(np.concatenate(([1], column.astype(int), [1]))))
        if all(end - start <= GAP for start, end in zip(white[::2], white[1::2])):
            return True
    return False
