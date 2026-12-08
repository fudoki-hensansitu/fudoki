SCOPE = 'document'
OPTIONS = {'const': True}


def owner(tokens: list, piece: list, centre) -> int | None:
    y = centre(piece)
    slack = .5 * max(g.y1 - g.y0 for g in piece)
    above = [i for i, (_, token) in enumerate(tokens) if centre(token) <= y + slack]
    if not above:
        return None
    row = max(centre(tokens[i][1]) for i in above)
    return max((i for i in above if centre(tokens[i][1]) >= row - slack), key=lambda i: tokens[i][0])
