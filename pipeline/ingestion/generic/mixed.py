from __future__ import annotations

from collections import Counter

from ingestion.generic.layout import _frames, is_amount
from ingestion.generic.observe import Page, Rule, Word
from ingestion.lib import pdf_rules

EDGE_TOLERANCE = 4.0
WIDTH_TOLERANCE = .03


def numbers(source: dict, scope: list[int]) -> list[int]:
    wanted = {page for item in source.get('ocr', ()) for page in item['request']['pages']}
    return sorted(wanted & set(scope))


def learn_frames(pages: list[Page], spread: dict | None = None, staircase: bool = False) -> Counter:
    found: Counter = Counter()
    for page in pages:
        verticals = [r for r in page.rules if r.vertical]
        for x0, _, top, _, edges in _frames(page, spread, staircase):
            spans = []
            for edge in edges[1:-1]:
                near = [r for r in verticals if abs(r.x0 - edge) <= 3]
                spans.append((round(min(r.y0 for r in near) - top, 1), round(max(r.y1 for r in near) - top, 1)) if near else None)
            found[tuple(round(e - x0) for e in edges), tuple(spans)] += 1
    return found


def learn_origins(pages: list[Page], spread: dict | None = None, staircase: bool = False) -> list[tuple[float, float]]:
    return [(x1 - x0, x0) for page in pages for x0, x1, *_ in _frames(page, spread, staircase)]


def shift(page: Page, origins: list[tuple[float, float]], spread: dict | None = None, staircase: bool = False) -> float:
    shifts = []
    for x0, x1, *_ in _frames(page, spread, staircase):
        fitting = [left for width, left in origins if abs(width / (x1 - x0) - 1) <= WIDTH_TOLERANCE]
        if not fitting:
            return 0.0
        shifts.append(min(fitting, key=lambda left: abs(left - x0)) - x0)
    if not shifts or max(shifts) - min(shifts) > EDGE_TOLERANCE or abs(shifts[0]) < EDGE_TOLERANCE:
        return 0.0
    return shifts[0]


def aligned(page: Page, origins: list[tuple[float, float]], spread: dict | None = None, staircase: bool = False) -> Page:
    return moved(page, shift(page, origins, spread, staircase))


def moved(page: Page, dx: float) -> Page:
    if not dx:
        return page
    return Page(page.number, page.width, page.height,
                [Word(w.text, w.x0 + dx, w.y0, w.x1 + dx, w.y1) for w in page.words],
                [Rule(r.x0 + dx, r.y0, r.x1 + dx, r.y1) for r in page.rules])


def moved_unread(observation: dict, shifts: dict[int, float]) -> dict:
    def move(page: dict, key: str) -> list:
        dx = shifts.get(page['page_number'], 0.0)
        return [[x0 + dx, y0, x1 + dx, y1] for x0, y0, x1, y1 in page.get(key, [])]
    return {**observation, 'pages': [{**page, 'unread_ink': move(page, 'unread_ink'), 'unread_seams': move(page, 'unread_seams')}
                                     for page in observation.get('pages', [])]}


def gated(logicals: list) -> list:
    return [logical for logical in logicals if logical.ocr]


def unlearned_amounts(logicals: list, ocr_pages: frozenset, observation: dict | None = None) -> list[dict]:
    unknown = [band for logical in logicals for band in logical.bands
               if band.kind is None and not band.ignored and not band.excluded and band.page in ocr_pages]
    found = [{'kind': 'amount in a column of no kind', 'page': glyph.page, 'box': glyph.original, 'header': '／'.join(band.header)}
             for band in unknown for glyph in band.words if is_amount(glyph.text)]
    for page in (observation or {}).get('pages', []):
        for box in page.get('unread_ink', []):
            cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
            found += [{'kind': 'amount in a column of no kind', 'page': page['page_number'], 'box': box, 'header': '／'.join(band.header)}
                      for band in unknown if band.page == page['page_number']
                      and band.x0 - band.offset < cx < band.x1 - band.offset and band.body_top < cy < band.body_bottom]
    return found


def frame_rules(page: Page, layouts: Counter, spread: dict | None = None, staircase: bool = False) -> list[Rule]:
    added: list[Rule] = []
    for x0, x1, top, bottom, edges in _frames(page, spread, staircase):
        own = [e - x0 for e in edges]
        for (template, spans), _ in layouts.most_common():
            scale = (x1 - x0) / template[-1]
            if abs(scale - 1) > WIDTH_TOLERANCE:
                continue
            scaled = [e * scale for e in template]
            if not all(any(abs(o - t) <= EDGE_TOLERANCE for t in scaled) for o in own):
                continue
            for edge, span in zip(scaled[1:-1], spans):
                if span is not None and not any(abs(o - edge) <= EDGE_TOLERANCE for o in own):
                    added.append(Rule(x0 + edge, top + span[0], x0 + edge, min(bottom, top + span[1])))
            break
    return added


def completing(layouts: Counter, spread: dict | None = None, staircase: bool = False):
    def complete(detected: pdf_rules.PageRules) -> pdf_rules.PageRules:
        from dataclasses import replace
        page = Page(detected.page, detected.width, detected.height, [],
                    [Rule(r.position, r.start, r.position, r.end) for r in detected.vertical]
                    + [Rule(r.start, r.position, r.end, r.position) for r in detected.horizontal])
        added = frame_rules(page, layouts, spread, staircase)
        thickness = max((r.thickness for r in detected.vertical), default=0.0)
        return replace(detected, vertical=tuple(sorted([*detected.vertical, *(pdf_rules.Rule(r.x0, r.y0, r.y1, thickness) for r in added)],
                                                       key=lambda r: (r.position, r.start)))) if added else detected
    return complete
