SCOPE = 'document'
OPTIONS = {'const': True}

SCALES = [1 + step / 1000 for step in range(10, 101)]
WITHIN = 1.5


def matches(shorter: list[float], longer: list[float]) -> int:
    best = 0
    for first, second in ((shorter, longer), (longer, shorter)):
        for scale in SCALES:
            best = max(best, sum(1 for y in second
                                 if any(abs(second[-1] - (first[-1] - x) / scale - y) <= WITHIN for x in first)))
    return best
