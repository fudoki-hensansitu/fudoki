from pathlib import Path

from ingestion.lib import pdf_rules

SCOPE = 'document'
OPTIONS = {'const': True}

SHORTEST = 15.0
THICKNESS = .5


def detected(pdf: Path, number: int) -> pdf_rules.PageRules:
    from ingestion.generic.observe import observe
    page = observe(pdf, [number])[0]
    vertical = sorted((pdf_rules.Rule(r.x0, r.y0, r.y1, THICKNESS) for r in page.rules
                       if r.vertical and r.y1 - r.y0 >= SHORTEST), key=lambda r: (r.position, r.start))
    horizontal = sorted((pdf_rules.Rule(r.y0, r.x0, r.x1, THICKNESS) for r in page.rules
                         if not r.vertical and r.x1 - r.x0 >= SHORTEST), key=lambda r: (r.position, r.start))
    return pdf_rules.PageRules(number, round(page.width, 1), round(page.height, 1), tuple(vertical), tuple(horizontal))
