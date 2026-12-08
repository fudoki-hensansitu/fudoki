from collections import defaultdict

SCOPE = 'document'
OPTIONS = {'const': True}

TOTAL = 10.0
REACH = 1.5


def edges(page) -> set[float]:
    horizontals = [r for r in page.rules if not r.vertical]
    pieces: dict[float, list] = defaultdict(list)
    for rule in page.rules:
        if rule.vertical:
            pieces[round(rule.x0, 1)].append(rule)
    at_rule = lambda x, y: any(abs(h.y0 - y) <= REACH and h.x0 - REACH <= x <= h.x1 + REACH for h in horizontals)
    return {x for x, rules in pieces.items()
            if sum(r.y1 - r.y0 for r in rules) >= TOTAL and all(at_rule(x, r.y0) and at_rule(x, r.y1) for r in rules)}
