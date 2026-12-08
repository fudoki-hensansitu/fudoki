from dataclasses import replace

SCOPE = 'document'
OPTIONS = {'const': True}
PAD = 1.5
COLUMN = .8


def snap(words: list, verticals) -> list:
    longest = max((v.end - v.start for v in verticals), default=0)
    long = [v for v in verticals if v.end - v.start >= COLUMN * longest]
    top = min((v.start for v in long), default=0)
    columns = sorted((v for v in long if v.start <= top + 3), key=lambda v: v.position)
    if len(columns) < 2:
        return words
    left, right, bottom = columns[0].position, columns[1].position, columns[0].end
    boxes = [v for v in verticals if left + 1 < v.position < right - 1]
    result = []
    for word in words:
        middle = (word.y0 + word.y1) / 2
        if left < word.x0 and word.x1 <= right + 1 and top < middle < bottom:
            edge = max([v.position for v in boxes if v.position < word.x0 and v.start <= middle <= v.end], default=left)
            word = replace(word, x0=edge + PAD)
        result.append(word)
    return result
