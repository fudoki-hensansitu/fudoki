import dataclasses
from ingestion.generic.layout import lines, normalize
from ingestion.generic.tree import CODE, _cell, code_columns

CODE_WIDTH = 12


def select(bands):
    subject_bands, mode, count = code_columns(bands)
    if not subject_bands:
        return subject_bands, mode, count
    last = subject_bands[-1]
    following = bands.index(last) + 1
    if following >= len(bands):
        return subject_bands, mode, count
    shared = bands[following]
    split = getattr(shared, 'subject_split', None)
    if split is not None:
        return [*subject_bands, *split], mode, count + len(split) - 1
    if shared.kind != 'label':
        return subject_bands, mode, count
    under_last = shared.header[:len(last.header)] == last.header and shared.header != last.header
    holds_moku = last.header[-1] != '目' and '目' in shared.header
    if not (under_last or holds_moku):
        return subject_bands, mode, count
    edge = shared.x0 + CODE_WIDTH
    numbers = [w for line in lines(shared.words) for w in line[:1] if holds_moku and CODE.match(normalize(w.text)) and w.x0 < edge]
    coded = [line_centre(line) for line in lines([w for band in subject_bands for w in band.words])
             if any(CODE.match(normalize(w.text)) for w in line)]
    coded += [(w.y0 + w.y1) / 2 for w in numbers]
    cells = {_cell(shared, y) for y in coded}
    own, rest = [], []
    for line in lines(shared.words):
        centre = line_centre(line)
        (own if _cell(shared, centre) in cells or any(abs(centre - y) <= 3 for y in coded) else rest).extend(line)
    if not own:
        return subject_bands, mode, count
    if holds_moku:
        header = shared.header[:shared.header.index('目') + 1]
        number_ids = {id(w) for w in numbers}
        code_band = dataclasses.replace(shared, x1=edge, header=header, words=[w for w in own if id(w) in number_ids])
        names = dataclasses.replace(shared, x0=edge, header=header, words=[w for w in own if id(w) not in number_ids])
        split = [code_band, names]
    else:
        split = [dataclasses.replace(shared, words=own, header=last.header)]
    shared.words = rest
    shared.subject_split = split
    return [*subject_bands, *split], mode, count + len(split) - 1


def line_centre(line):
    return sum((w.y0 + w.y1) / 2 for w in line) / len(line)
