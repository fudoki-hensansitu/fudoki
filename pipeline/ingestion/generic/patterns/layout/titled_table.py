from ingestion.generic import layout
from ingestion.generic.layout import lines, normalize, text
from ingestion.generic.observe import Page
from ingestion.generic.patterns.layout.purpose_section import crossed, MIN_RULE


def section(page: Page, title: str, continued: list[int], table: int = 1) -> Page:
    verticals = [rule for rule in page.rules if rule.vertical and rule.y1 - rule.y0 >= MIN_RULE]
    rows = sorted(lines(list(page.words)), key=lambda line: min(w.y0 for w in line))
    if page.number in continued:
        start, top = -1, 0.0
    else:
        found = [index for index, line in enumerate(rows)
                 if normalize(text(line)).replace(' ', '').startswith(title) and not crossed(line, verticals)]
        if len(found) != 1:
            raise ValueError(f'Page {page.number}: expected one title {title} outside the tables, found {len(found)}')
        start = found[0]
        top = max(w.y1 for w in rows[start])
    bottom, inside, seen = page.height, False, 0
    for line in rows[start + 1:]:
        if crossed(line, verticals):
            inside = True
        elif inside:
            seen += 1
            bottom = min(w.y0 for w in line)
            if seen == (table if page.number in continued else 1):
                break
            top, inside, bottom = bottom, False, page.height
    if not inside:
        raise ValueError(f'Page {page.number}: no ruled table under {title if start >= 0 else "the top of the page"}')
    words = [w for w in page.words if top <= (w.y0 + w.y1) / 2 < bottom]
    rules = [r for r in page.rules if top <= min(r.y0, r.y1) and max(r.y0, r.y1) <= bottom]
    return Page(page.number, page.width, page.height, words, rules)


def read(pages, *, header=None, **options):
    declared = (header or {}).get('section')
    if not declared:
        raise ValueError('The layout pattern titled_table needs header.section')
    cut = [section(page, declared['title'], declared.get('continued', []), declared.get('table', 1))
           for page in pages]
    pages = layout.logical_pages(cut, header=header, **options)
    for logical in pages:
        logical.reprints = False
    return pages
