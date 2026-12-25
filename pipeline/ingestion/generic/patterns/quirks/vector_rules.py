from dataclasses import replace
from pathlib import Path

from ingestion.lib import page_image, pdf_rules

SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {
    'type': 'object', 'additionalProperties': False, 'required': ['scan_dpi', 'dark'],
    'properties': {
        'scan_dpi': {'type': 'integer', 'minimum': 145, 'maximum': 600,
                     'description': 'The page is a scan of one bit a pixel, and the usual render drops a rule one pixel thick '
                                    '(福岡県の予算: a line between two 節). Its row rules are also read at the resolution of the scan.'},
        'dark': {'type': 'integer', 'minimum': 129, 'maximum': 255},
        'rows': {
            'type': 'array', 'minItems': 1,
            'description': 'Row rules the page prints and the scan breaks into pieces too short to read, declared from the original.',
            'items': {'type': 'object', 'additionalProperties': False, 'required': ['page', 'y', 'x_range'], 'properties': {
                'page': {'type': 'integer', 'minimum': 1}, 'y': {'type': 'number', 'minimum': 0},
                'x_range': {'type': 'array', 'minItems': 2, 'maxItems': 2, 'items': {'type': 'number', 'minimum': 0}}}}},
        'skewed': {'const': True, 'description': 'The scan is turned a little: the pieces of a stepped rule are joined, as '
                                                 'the layout settings `skewed` and `skewed_columns` do.'}}}]}

SHORTEST = 15.0
THICKNESS = .5
PIECE = 13.0
ROW_PIECE = 7.0
ROW = 100.0
COLUMN = 30.0
LOST_END = 50.0
DOUBLED = 4.0


def undoubled(columns: tuple[pdf_rules.Rule, ...]) -> tuple[pdf_rules.Rule, ...]:
    kept: list[pdf_rules.Rule] = []
    for rule in sorted(columns, key=lambda r: (r.start - r.end, r.position)):
        if not any(abs(q.position - rule.position) <= DOUBLED and q.start - 3 <= rule.start and rule.end <= q.end + 3 for q in kept):
            kept.append(rule)
    return tuple(sorted(kept, key=lambda r: (r.position, r.start)))


def with_lost_rows(found: pdf_rules.PageRules, finer: pdf_rules.PageRules) -> pdf_rules.PageRules:
    lost = [r for r in finer.horizontal if not any(abs(r.position - known.position) <= 2 and known.start < r.end and r.start < known.end
                                                   for known in found.horizontal)]
    def whole(rule: pdf_rules.Rule) -> pdf_rules.Rule:
        same = [r for r in finer.vertical if abs(r.position - rule.position) <= 1.5 and r.start < rule.end and rule.start < r.end]
        return replace(rule, start=min([rule.start, *(r.start for r in same)]), end=max([rule.end, *(r.end for r in same)]))
    return replace(found, horizontal=tuple(sorted([*found.horizontal, *lost], key=lambda r: (r.position, r.start))),
                   vertical=undoubled(tuple(whole(r) for r in found.vertical)))


def joined(pdf: Path, found: pdf_rules.PageRules, dpi: int, dark: int) -> pdf_rules.PageRules:
    scale = 72 / dpi
    ink = page_image.render(pdf, found.page, dpi) < dark
    pieces = pdf_rules._merge(pdf_rules._runs(ink, int(PIECE / scale)), scale)
    rows = pdf_rules._chained(pdf_rules._merge(pdf_rules._runs(ink.T, int(ROW_PIECE / scale)), scale), ROW)
    columns = pdf_rules._chained(pieces, COLUMN)
    return framed(with_lost_rows(replace(found, vertical=undoubled(columns)), replace(found, horizontal=rows)))


def framed(found: pdf_rules.PageRules) -> pdf_rules.PageRules:
    def reached(end: float, y: float) -> float:
        return min((r.position for r in found.vertical if r.covers(y, 2) and abs(r.position - end) <= LOST_END),
                   key=lambda x: abs(x - end), default=end)
    return replace(found, horizontal=tuple(
        replace(r, start=min(r.start, reached(r.start, r.position)), end=max(r.end, reached(r.end, r.position)))
        if r.end - r.start >= found.width / 2 else r for r in found.horizontal))


def detected(pdf: Path, number: int) -> pdf_rules.PageRules:
    from ingestion.generic.patterns import document_quirk
    quirk = document_quirk('vector_rules')
    if quirk is not None and isinstance(quirk.value, dict):
        skewed = bool(quirk.value.get('skewed'))

        def read(dpi: int) -> pdf_rules.PageRules:
            found = pdf_rules.detect(pdf, number, dpi=dpi, dark=quirk.value['dark'], spread_rows=True, skewed=skewed)
            return joined(pdf, found, dpi, quirk.value['dark']) if skewed else found
        declared = tuple(pdf_rules.Rule(row['y'], *row['x_range'], THICKNESS) for row in quirk.value.get('rows', ()) if row['page'] == number)
        found = with_lost_rows(read(pdf_rules.DPI), read(quirk.value['scan_dpi']))
        return replace(found, horizontal=tuple(sorted([*found.horizontal, *declared], key=lambda r: (r.position, r.start))))
    from ingestion.generic.observe import observe
    page = observe(pdf, [number])[0]
    vertical = sorted((pdf_rules.Rule(r.x0, r.y0, r.y1, THICKNESS) for r in page.rules
                       if r.vertical and r.y1 - r.y0 >= SHORTEST), key=lambda r: (r.position, r.start))
    horizontal = sorted((pdf_rules.Rule(r.y0, r.x0, r.x1, THICKNESS) for r in page.rules
                         if not r.vertical and r.x1 - r.x0 >= SHORTEST), key=lambda r: (r.position, r.start))
    return pdf_rules.PageRules(number, round(page.width, 1), round(page.height, 1), tuple(vertical), tuple(horizontal))
