from collections import defaultdict

from ingestion.generic.layout import SUBJECT_LEVELS, normalize
from ingestion.generic.patterns import document_quirk

SCOPE = 'document'
OPTIONS = {'const': True}


def relevel(coded: list, nodes: list, centres: list[float], edge) -> None:
    names: dict[int, list[float]] = defaultdict(list)
    glued = document_quirk('glued_subject_codes')
    for item in coded:
        line = next((line for line in getattr(item, 'lines', ()) if line and normalize(line[0].text) == item.code), None)
        start = line[1].x0 if line is not None and len(line) > 1 else None
        if start is None and glued is not None and item.glyphs and glued.module.digits(item.glyphs[0]) == item.code \
                and len(item.glyphs[0].text) > len(item.code) + 1:
            start = item.glyphs[0].x0 + (len(item.code) + 1) * glued.module.digit_width(item.glyphs[0])
        if start is not None:
            names[item.level].append(start - item.indent + edge(item))
    starts = {level: sorted(xs)[len(xs) // 2] for level, xs in names.items() if len(xs) >= 3}
    ordered = [starts.get(level) for level in range(len(centres))]
    if len(centres) > 1 and None not in ordered and all(b - a > 3 for a, b in zip(ordered, ordered[1:])):
        for item in nodes:
            near = lambda xs: min(abs(x - edge(item)) for x in xs)
            if item.code is None and near(starts.values()) <= near(centres):
                item.level = min(starts, key=lambda level: abs(starts[level] - edge(item)))
                item.level_name = SUBJECT_LEVELS[item.level] if item.level < len(SUBJECT_LEVELS) else None
