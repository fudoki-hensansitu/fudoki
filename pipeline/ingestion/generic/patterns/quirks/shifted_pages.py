SCOPE = 'document'
OPTIONS = {'const': True}

SLACK = 3


def align(logicals: list) -> None:
    if not logicals:
        return
    base = min(b.x0 for b in logicals[0].bands)
    for logical in logicals[1:]:
        offset = base - min(b.x0 for b in logical.bands)
        if abs(offset) <= SLACK or any(b.offset for b in logical.bands):
            continue
        for band in logical.bands:
            band.x0 += offset; band.x1 += offset; band.offset = offset
            band.spans = [(a + offset, b + offset, t) for a, b, t in band.spans]
            for word in band.words:
                word.x0 += offset; word.x1 += offset; word.offset = offset
