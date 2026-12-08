SCOPE = 'document'
OPTIONS = {'const': True}

TOUCH = 3


def full_rules(horizontals, joined, reach: float) -> list[float]:
    rules = sorted(joined(horizontals), key=lambda r: r.x0)
    runs: list[list] = []
    for rule in rules:
        if runs and rule.x0 <= max(r.x1 for r in runs[-1]) + TOUCH:
            runs[-1].append(rule)
        else:
            runs.append([rule])
    heights = set()
    for run in runs:
        left, right = min(r.x0 for r in run), max(r.x1 for r in run)
        heights.update(round(r.y0, 2) for r in run if r.x0 <= left + reach and r.x1 >= right - reach)
    return sorted(heights)
