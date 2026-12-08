import re

from ingestion.generic import layout
from ingestion.generic.layout import Glyph, lines, normalize, runs, text

TITLE = re.compile(r'^([0-9]*)(款|項)(.+)$')
RUNNING = re.compile(r'^[(（]款[)）]([0-9]+)(.+?)(?:[(（]項[)）]([0-9]*)(.+))?$')
AMOUNT = re.compile(r'^([△▲]?[0-9]{1,3}(?:,[0-9]{3})*)(百万円|千円|円)$')
REACH = 3
MIN_RULE = 10


def between_tables(word: Glyph, band: layout.Band, verticals: list) -> bool:
    left, right = band.x0 - band.offset - REACH, band.x1 - band.offset + REACH
    middle = (word.y0 + word.y1) / 2
    return not any(left <= rule.x0 <= right and rule.y0 - 1 <= middle <= rule.y1 + 1 for rule in verticals)


def cut_unit(run: list[Glyph], unit: str) -> list[Glyph]:
    if normalize(run[-1].text) == unit:
        return run[:-1]
    last = run[-1]
    width = (last.x1 - last.x0) / len(last.text)
    keep = len(last.text) - len(unit)
    return [*run[:-1], Glyph(last.text[:keep], last.x0, last.y0, last.x0 + keep * width, last.y1, last.page, last.offset)]


def titles(logical: layout.Logical, heading: str | None) -> list[tuple[str, str, str, list[Glyph], tuple | None]]:
    found = []
    pages = sorted({g.page for g in logical.outside})
    for line in (line for page in pages for line in lines([g for g in logical.outside if g.page == page])):
        if any(logical.below_foot(g) for g in line):
            continue
        parts = runs(line)
        amount = None
        if len(parts) > 1:
            shown = AMOUNT.fullmatch(normalize(text(parts[-1])))
            if shown:
                amount = cut_unit(parts.pop(), shown.group(2))
        name = [g for part in parts for g in part]
        match = TITLE.match(normalize(text(name)))
        running = RUNNING.match(normalize(text(name))) if not match and amount is None else None
        if running:
            cut = next((i for i, g in enumerate(name) if '項' in g.text), len(name))
            kan, kou = name[:cut] or name, name[cut:] or name
            found.append(('款', running.group(1), running.group(2), kan, None))
            if running.group(4):
                low = max(g.y0 for g in kan) + .01
                height = max(g.y1 - g.y0 for g in kan)
                kou = [Glyph(g.text, g.x0, low, g.x1, low + height, g.page, g.offset) for g in kou]
                found.append(('項', running.group(3) or None, running.group(4), kou, None))
            continue
        if not match or (not match.group(1) and amount is None):
            continue
        if amount is not None and not heading:
            raise ValueError(f'A title prints an amount with no heading: p{name[0].page} {normalize(text(line))!r}; '
                             'declare the heading it is under (`header.title_amount`)')
        found.append((match.group(2), match.group(1) or None, match.group(3), name, (heading, amount) if amount else None))
    return found


def read(pages, **options):
    logicals = layout.logical_pages(pages, **options)
    heading = (options.get('header') or {}).get('title_amount')
    verticals = {page.number: [rule for rule in page.rules if rule.vertical and rule.y1 - rule.y0 >= MIN_RULE]
                 for page in pages}
    for logical in logicals:
        for band in logical.bands:
            moved = [w for w in band.words if between_tables(w, band, verticals[band.page])]
            if moved:
                gone = {id(w) for w in moved}
                band.words = [w for w in band.words if id(w) not in gone]
                logical.outside.extend(Glyph(w.text, *w.original, w.page, 0) for w in moved)
        logical.level_titles = titles(logical, heading)
    return logicals
