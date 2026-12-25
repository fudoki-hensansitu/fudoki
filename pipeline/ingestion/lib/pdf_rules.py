from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ingestion.lib.page_image import DPI, render

DARK = 128


@dataclass(frozen=True)
class Rule:
    position: float
    start: float
    end: float
    thickness: float = 0.0

    def covers(self, value: float, tolerance: float = 0.0) -> bool:
        return self.start - tolerance <= value <= self.end + tolerance


@dataclass(frozen=True)
class PageRules:
    page: int
    width: float
    height: float
    vertical: tuple[Rule, ...]
    horizontal: tuple[Rule, ...]


def _runs(dark: np.ndarray, minimum: int) -> list[tuple[int, int, int]]:
    columns = np.flatnonzero(np.count_nonzero(dark, axis=0) >= max(minimum, 1))
    padded = np.zeros((len(columns), dark.shape[0] + 2), bool)
    padded[:, 1:-1] = dark[:, columns].T
    column, edge = np.nonzero(padded[:, 1:] != padded[:, :-1])
    starts, ends = edge[::2], edge[1::2]
    long = ends - starts >= minimum
    return list(zip(columns[column[::2][long]].tolist(), starts[long].tolist(), ends[long].tolist()))


def _merge(runs: list[tuple[int, int, int]], scale: float) -> tuple[Rule, ...]:
    groups: list[list[tuple[int, int, int]]] = []
    ending: dict[int, set[int]] = defaultdict(set)
    for run in runs:
        near = [index for index in ending[run[0] - 1] | ending[run[0] - 2]
                if run[1] < groups[index][-1][2] and groups[index][-1][1] < run[2]]
        if near:
            index = min(near)
            ending[groups[index][-1][0]].remove(index)
            groups[index].append(run)
        else:
            index = len(groups)
            groups.append([run])
        ending[run[0]].add(index)
    rules = [Rule(round(sum(r[0] + 0.5 for r in g) / len(g) * scale, 1),
                  round(min(r[1] for r in g) * scale, 1), round(max(r[2] for r in g) * scale, 1),
                  round((g[-1][0] - g[0][0] + 1) * scale, 2))
             for g in groups]
    return tuple(sorted(rules, key=lambda rule: (rule.position, rule.start)))


def _chained(rules: tuple[Rule, ...], minimum: float, drift: float = 1.5, gap: float = 3.0) -> tuple[Rule, ...]:
    chains: list[list[Rule]] = []
    for rule in sorted(rules, key=lambda r: (r.start, r.position)):
        chain = next((c for c in chains if abs(c[-1].position - rule.position) <= drift
                      and -gap <= rule.start - c[-1].end <= gap), None)
        if chain is None:
            chains.append([rule])
        else:
            chain.append(rule)
    joined = [Rule(round(sum(r.position * (r.end - r.start) for r in c) / max(sum(r.end - r.start for r in c), 1e-9), 1),
                   c[0].start, c[-1].end, max(r.thickness for r in c)) for c in chains]
    return tuple(sorted((r for r in joined if r.end - r.start >= minimum), key=lambda rule: (rule.position, rule.start)))


def detect(pdf: Path, page: int, *, dpi: int = DPI, vertical_fraction: float = 0.05,
           horizontal_fraction: float = 0.2, dark: int = DARK, skewed: bool = False,
           skewed_columns: bool = False, spread_rows: bool = False) -> PageRules:
    image = render(pdf, page, dpi)
    ink = image < dark
    if spread_rows:
        horizontal_fraction /= 3
    scale = 72 / dpi
    height, width = ink.shape
    if skewed:
        horizontal = _chained(_merge(_runs(ink.T, int(width * horizontal_fraction / 4)), scale),
                              width * horizontal_fraction * scale)
    else:
        horizontal = _merge(_runs(ink.T, int(width * horizontal_fraction)), scale)
    if skewed_columns:
        vertical = _chained(_merge(_runs(ink, int(height * vertical_fraction / 4)), scale),
                            height * vertical_fraction * scale)
    else:
        vertical = _merge(_runs(ink, int(height * vertical_fraction)), scale)
    return PageRules(page, round(width * scale, 1), round(height * scale, 1), vertical, horizontal)
