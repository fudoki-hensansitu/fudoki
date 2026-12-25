from dataclasses import replace
from pathlib import Path

from ingestion.lib import pdf_rules

SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {
    'type': 'object', 'additionalProperties': False, 'required': ['scan_dpi', 'dark'],
    'properties': {
        'scan_dpi': {'type': 'integer', 'minimum': 145, 'maximum': 600,
                     'description': 'The page is a scan of one bit a pixel, and the usual render drops a rule one pixel thick '
                                    '(福岡県の予算: a line between two 節). Its row rules are also read at the resolution of the scan.'},
        'dark': {'type': 'integer', 'minimum': 129, 'maximum': 255}}}]}

SHORTEST = 15.0
THICKNESS = .5


def with_lost_rows(found: pdf_rules.PageRules, finer: pdf_rules.PageRules) -> pdf_rules.PageRules:
    lost = [r for r in finer.horizontal if not any(abs(r.position - known.position) <= 2 and known.start < r.end and r.start < known.end
                                                   for known in found.horizontal)]
    return replace(found, horizontal=tuple(sorted([*found.horizontal, *lost], key=lambda r: (r.position, r.start))))


def detected(pdf: Path, number: int) -> pdf_rules.PageRules:
    from ingestion.generic.patterns import document_quirk
    quirk = document_quirk('vector_rules')
    if quirk is not None and isinstance(quirk.value, dict):
        read = lambda dpi: pdf_rules.detect(pdf, number, dpi=dpi, dark=quirk.value['dark'], spread_rows=True)
        return with_lost_rows(read(pdf_rules.DPI), read(quirk.value['scan_dpi']))
    from ingestion.generic.observe import observe
    page = observe(pdf, [number])[0]
    vertical = sorted((pdf_rules.Rule(r.x0, r.y0, r.y1, THICKNESS) for r in page.rules
                       if r.vertical and r.y1 - r.y0 >= SHORTEST), key=lambda r: (r.position, r.start))
    horizontal = sorted((pdf_rules.Rule(r.y0, r.x0, r.x1, THICKNESS) for r in page.rules
                         if not r.vertical and r.x1 - r.x0 >= SHORTEST), key=lambda r: (r.position, r.start))
    return pdf_rules.PageRules(number, round(page.width, 1), round(page.height, 1), tuple(vertical), tuple(horizontal))
