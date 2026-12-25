from __future__ import annotations

from dataclasses import astuple, dataclass, replace
from pathlib import Path

import numpy as np

from ingestion.generic.patterns import document_quirk
from ingestion.lib import page_image, pdf_rules

QUIRKS = ('vector_rules', 'page_edge_rules', 'dotted_column_rules', 'skewed_cell_rows', 'gapped_column_rules')


@dataclass(frozen=True)
class Reading:
    skewed: bool = False
    skewed_columns: bool = False
    spread_rows: bool = False
    staircase: bool = False
    row_columns: bool = False


def read(pdf: Path, number: int, dark: int, how: Reading, found: pdf_rules.PageRules | None = None) -> pdf_rules.PageRules:
    if not found:
        found = vector.module.detected(pdf, number) if (vector := document_quirk('vector_rules')) is not None \
            else pdf_rules.detect(pdf, number, dark=dark, skewed=how.skewed, skewed_columns=how.skewed_columns,
                                  spread_rows=how.spread_rows)
    if (edges := document_quirk('page_edge_rules')) is not None:
        found = edges.module.dropped(found, *([edges.value] if edges.value is not True else []))
    if (dotted := document_quirk('dotted_column_rules')) is not None:
        found = dotted.module.added(pdf, found, dark)
    return short_rows(pdf, found, dark, how.staircase, how.row_columns)


def read_all(pdf: Path, sha: str, darks: dict[int, int], how: Reading) -> dict[int, pdf_rules.PageRules]:
    from ingestion.generic.observations import remembered
    settings = {'darks': sorted(darks.items()), 'how': astuple(how),
                'quirks': {name: quirk.value for name in QUIRKS if (quirk := document_quirk(name)) is not None}}
    rules = remembered(sha, settings, lambda: [astuple(read(pdf, number, dark, how)) for number, dark in darks.items()])
    return {number: pdf_rules.PageRules(number, width, height, tuple(pdf_rules.Rule(*r) for r in vertical),
                                        tuple(pdf_rules.Rule(*r) for r in horizontal))
            for number, width, height, vertical, horizontal in rules}


def short_rows(pdf: Path, detected: pdf_rules.PageRules, dark: int = pdf_rules.DARK,
               staircase: bool = False, row_columns: bool = False) -> pdf_rules.PageRules:
    if len(detected.vertical) < 2:
        return detected
    image = page_image.render(pdf, detected.page)
    scale = pdf_rules.DPI / 72
    vertical = sorted(detected.vertical, key=lambda r: r.position)
    skewed = document_quirk('skewed_cell_rows')
    runs = []
    for left, right in (skewed.module.pairs(vertical) if skewed is not None else zip(vertical, vertical[1:])):
        top, bottom = max(left.start, right.start), min(left.end, right.end)
        x0, x1 = round(left.position * scale), round(right.position * scale)
        if top >= bottom or x1 <= x0:
            continue
        y0, y1 = max(0, round(top * scale)), min(image.shape[0], round(bottom * scale))
        cell = image[y0:y1, x0:x1 + 1] < dark
        joined = skewed.module.joined(cell) if skewed is not None else np.all(cell, axis=1)
        runs.extend((y0 + int(y), x0, x1 + 1) for y in np.flatnonzero(joined))
    found = pdf_rules._merge(runs, 1 / scale)
    extra = [r for r in found if not any(abs(old.position - r.position) <= 1
             and old.start <= r.start + 1 and r.end <= old.end + 1 for old in detected.horizontal)]
    horizontal = sorted([*detected.horizontal, *extra], key=lambda r: (r.position, r.start))
    columns = []
    gapped = document_quirk('gapped_column_rules')
    for x in sorted({round(r.position, 1) for r in vertical}) if staircase else ():
        across = [r for r in horizontal if r.start - 1 <= x <= r.end + 1]
        for upper, lower in zip(across, across[1:]):
            top, bottom = upper.position, lower.position
            if bottom - top < 2:
                continue
            if any(abs(r.position - x) <= 1 and r.start <= top + 1 and bottom - 1 <= r.end for r in vertical):
                continue
            px, y0, y1 = round(x * scale), round(top * scale) + 1, round(bottom * scale)
            strip = image[y0:y1, max(0, px - 1):px + 2] < dark
            if y1 > y0 and (np.any(np.all(strip, axis=0)) or (gapped is not None and gapped.module.inked(strip))):
                columns.append(pdf_rules.Rule(x, top, bottom, vertical[0].thickness))
    for upper in horizontal if row_columns else ():
        lower = next((r for r in horizontal if r.position > upper.position + 1
                      and min(upper.end, r.end) - max(upper.start, r.start) > 2), None)
        if lower is None:
            continue
        left, right = max(upper.start, lower.start), min(upper.end, lower.end)
        y0, y1 = round(upper.position * scale) + 1, round(lower.position * scale)
        if lower.position - upper.position < 2 or right - left < 2 or y1 <= y0:
            continue
        x0 = round(left * scale)
        inked = np.all(image[y0:y1, x0:round(right * scale) + 1] < dark, axis=0)
        edges = np.flatnonzero(np.diff(np.concatenate(([0], inked.astype(int), [0]))))
        for start, end in zip(edges[::2], edges[1::2]):
            x = float(x0 + (start + end - 1) / 2) / scale
            if end - start > 4 or any(abs(r.position - x) <= 1 and r.start <= upper.position + 1
                                      and lower.position - 1 <= r.end for r in [*vertical, *columns]):
                continue
            columns.append(pdf_rules.Rule(round(x, 1), upper.position, lower.position, vertical[0].thickness))
    return replace(detected, horizontal=tuple(horizontal),
                   vertical=tuple(sorted([*detected.vertical, *columns], key=lambda r: (r.position, r.start))))
