from dataclasses import replace

from ingestion.generic import layout
from ingestion.generic.layout import normalize
from ingestion.generic.observe import Page, Word
from ingestion.generic.patterns import document_quirk

REACH = 1.5
REASON = '同じ表に続けて印字された別の会計の行。この会計の金額ではない。'


def letters(word: Word) -> list[Word]:
    count = len(word.text)
    width, height = (word.x1 - word.x0) / count, (word.y1 - word.y0) / count
    if word.y1 - word.y0 > 1.5 * (word.x1 - word.x0):
        return [Word(c, word.x0, word.y0 + n * height, word.x1, word.y0 + (n + 1) * height) for n, c in enumerate(word.text)]
    return [Word(c, word.x0 + n * width, word.y0, word.x0 + (n + 1) * width, word.y1) for n, c in enumerate(word.text)]


def upright(words: list[Word]) -> set[str]:
    columns: list[list[Word]] = []
    for letter in sorted((letter for word in words for letter in letters(word)), key=lambda w: -(w.x0 + w.x1)):
        if columns and columns[-1][0].x0 < (letter.x0 + letter.x1) / 2:
            columns[-1].append(letter)
        else:
            columns.append([letter])
    read = [''.join(w.text for w in sorted(column, key=lambda w: w.y0)) for column in columns]
    return {normalize(''.join(read)), normalize(''.join(reversed(read)))}


def frame_of(page: Page) -> tuple:
    frames = layout._frames(page)
    if len(frames) != 1:
        raise ValueError(f'Page {page.number}: stacked accounts need one ruled table, found {len(frames)}')
    return frames[0]


def row_rules(page: Page) -> list:
    return layout._joined([r for r in page.rules if not r.vertical])


def account_cell(page: Page, account: str) -> tuple[float, float, float] | None:
    frame = frame_of(page)
    bottom, edges = frame[3:]
    start = layout._header_bottom(page, frame)
    rules = [r for r in row_rules(page) if start - 1 <= r.y0 <= bottom + 1]
    found = []
    for left, right in zip(edges, edges[1:]):
        inside = [w for w in page.words if left < (w.x0 + w.x1) / 2 < right]
        rows = sorted(r.y0 for r in rules if layout._covers(r, (left + right) / 2))
        found += [(right, top, end) for top, end in zip(rows, rows[1:])
                  if normalize(account) in upright([w for w in inside if top < (w.y0 + w.y1) / 2 < end])]
    if len(found) > 1:
        raise ValueError(f'Page {page.number}: the account {account} is printed over {len(found)} blocks of rows')
    return found[0] if found else None


def cut(page: Page, top: float, bottom: float, left: float | None = None) -> tuple[Page, list[dict]]:
    frame = frame_of(page)
    x0, x1, _, end = frame[:4]
    start = layout._header_bottom(page, frame)
    rules = row_rules(page)
    if any(not any(abs(r.y0 - y) <= REACH for r in rules) for y in (top, bottom)):
        raise ValueError(f'Page {page.number}: no row rules at {top:.1f} and {bottom:.1f}, the rows of the account on the page before')
    left = x0 if left is None else left
    middle = lambda w: (w.y0 + w.y1) / 2
    words = [w for w in page.words if (w.x0 + w.x1) / 2 > left and (middle(w) < start or top < middle(w) < bottom)]
    kept = [replace(r, y1=min(r.y1, bottom)) for r in page.rules if r.vertical and r.x0 >= left - REACH and r.y0 < bottom]
    kept += [replace(r, x0=max(r.x0, left)) for r in page.rules if not r.vertical and r.x1 > left
             and (r.y0 < start - REACH or top - REACH <= r.y0 <= bottom + REACH)]
    others = [{'kind': '別の表', 'reason': REASON, 'page': page.number, 'bbox': [left, since, x1, until]}
              for since, until in ((start, top), (bottom, end)) if until - since > REACH]
    return Page(page.number, page.width, page.height, words, kept), others


def read(pages, **options):
    declared = document_quirk('stacked_account')
    if declared is None:
        raise ValueError('The layout pattern stacked_accounts needs the quirk stacked_account')
    account = declared.value
    read_pages, regions, facing = [], [], None
    for page in pages:
        cell = account_cell(page, account)
        if cell is not None:
            left, *facing = cell
            taken, others = cut(page, *facing, left)
        elif facing is not None:
            taken, others = cut(page, *facing)
            facing = None
        else:
            raise ValueError(f'Page {page.number}: no block of rows is labelled {account}')
        read_pages.append(taken)
        regions += others
    logicals = layout.logical_pages(read_pages, **options)
    for region in regions:
        next(logical for logical in logicals if region['page'] in logical.pages).excluded.append(region)
    return logicals
