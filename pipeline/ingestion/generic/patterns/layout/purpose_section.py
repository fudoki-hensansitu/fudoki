from ingestion.generic import layout
from ingestion.generic.layout import lines, normalize, text
from ingestion.generic.observe import Page

TITLE = '目的別'
SECTION = ('歳入', '歳出')
MIN_RULE = 10


def crossed(line, verticals) -> bool:
    middle = sum((w.y0 + w.y1) / 2 for w in line) / len(line)
    return any(rule.y0 - 1 <= middle <= rule.y1 + 1 for rule in verticals)


def section(page: Page, title: str = TITLE, whole: bool = False) -> Page:
    verticals = [rule for rule in page.rules if rule.vertical and rule.y1 - rule.y0 >= MIN_RULE]
    rows = sorted(lines(list(page.words)), key=lambda line: min(w.y0 for w in line))
    printed = lambda line: normalize(text(line)).replace(' ', '')
    titles = [index for index, line in enumerate(rows)
              if (printed(line).lstrip('◎') == title if whole else title in printed(line)) and not crossed(line, verticals)]
    if len(titles) != 1:
        raise ValueError(f'Page {page.number}: expected one title naming {title} outside the tables, found {len(titles)}')
    start = titles[0]
    top = max(w.y1 for w in rows[start])
    bottom, inside = page.height, False
    for line in rows[start + 1:]:
        if crossed(line, verticals):
            inside = True
        elif inside:
            bottom = min(w.y0 for w in line)
            break
        elif any(word in normalize(text(line)).replace(' ', '') for word in SECTION):
            break
    if not inside:
        raise ValueError(f'Page {page.number}: no ruled table under the title naming {title}')
    words = [w for w in page.words if top <= (w.y0 + w.y1) / 2 < bottom]
    rules = [r for r in page.rules if top <= min(r.y0, r.y1) and max(r.y0, r.y1) <= bottom]
    return Page(page.number, page.width, page.height, words, rules)


def read(pages, **options):
    return layout.logical_pages([section(page) for page in pages], **options)
