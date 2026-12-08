from ingestion.generic.observe import Page
from ingestion.generic.patterns import document_quirk

SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {'type': 'number', 'exclusiveMinimum': 0}]}

LONGEST = 5.5
SLACK = 1.


def drop(page: Page) -> None:
    value = document_quirk('glyph_strokes').value
    longest = LONGEST if value is True else float(value)

    def inside(rule) -> bool:
        return (max(rule.x1 - rule.x0, rule.y1 - rule.y0) <= longest
                and any(w.x0 - SLACK <= min(rule.x0, rule.x1) and max(rule.x0, rule.x1) <= w.x1 + SLACK
                        and w.y0 - SLACK <= min(rule.y0, rule.y1) and max(rule.y0, rule.y1) <= w.y1 + SLACK
                        for w in page.words))
    page.rules = [rule for rule in page.rules if not inside(rule)]
