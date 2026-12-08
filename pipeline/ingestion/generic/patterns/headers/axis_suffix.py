AXIS_WORDS = ('区分', '節')


def kind(segments, known):
    trimmed = list(segments)
    while len(trimmed) > 1 and trimmed[-1] in AXIS_WORDS:
        trimmed.pop()
    if len(trimmed) == len(segments):
        return None
    path = '／'.join(trimmed)
    return path if path in known or trimmed[-1] in known else None
