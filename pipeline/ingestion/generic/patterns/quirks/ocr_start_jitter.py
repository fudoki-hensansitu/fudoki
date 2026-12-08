SCOPE = 'document'
OPTIONS = {'const': True}
INDENT_SPAN = 6.0


def merge(centres: list[float]) -> list[float]:
    merged: list[list[float]] = []
    for centre in sorted(centres):
        if merged and centre - merged[-1][-1] < INDENT_SPAN:
            merged[-1].append(centre)
        else:
            merged.append([centre])
    return [sum(group) / len(group) for group in merged]
