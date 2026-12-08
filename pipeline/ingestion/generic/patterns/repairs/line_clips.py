from collections import Counter
STROKE = 12.
OWN_COPY = .1
SHOWN = type('Shown', (), {'__bool__': lambda self: True, '__repr__': lambda self: 'SHOWN'})()


def flat(clip) -> bool:
    return bool(clip) and clip[2] >= clip[0] and clip[3] >= clip[1] and (clip[2] == clip[0] or clip[3] == clip[1])


def prints_own_copy(found: list, width: float) -> bool:
    on_page = [visible for box, _, visible in found if box[2] > 0 and box[0] < width]
    return sum(on_page) >= OWN_COPY * len(on_page)


def without_outlines(rules: list) -> list:
    return [r for r in rules if max(r.x1 - r.x0, r.y1 - r.y0) >= STROKE]


def offset(pages: list[list]) -> float:
    found: Counter = Counter()
    for glyphs in pages:
        shown = [g for g in glyphs if g[2]]
        hidden = [g for g in glyphs if not g[2]]
        if not shown or not hidden:
            continue
        by_line: dict = {}
        for box, char, _ in shown:
            by_line.setdefault((char, round(box[1])), []).append(box[0])
        for box, char, _ in hidden[:400]:
            for dy in (-1, 0, 1):
                for x in by_line.get((char, round(box[1]) + dy), ()):
                    if 0 < abs(x - box[0]) < 30:
                        found[round(x - box[0], 1)] += 1
        if sum(found.values()) > 1000:
            break
    return found.most_common(1)[0][0] if found else 0.0


def moved(glyphs: list, dx: float) -> list:
    return [((box[0] + dx, box[1], box[2] + dx, box[3]), char, visible) if visible is SHOWN else (box, char, visible)
            for box, char, visible in glyphs]
