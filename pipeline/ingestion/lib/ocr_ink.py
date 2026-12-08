from __future__ import annotations

from collections import deque
from typing import Sequence

import numpy as np

RULE_RUN_PT = 14.0
BOX_PAD_PT = 1.5
JOIN_PX = 4
MIN_PIXELS = 9


def _strip_runs(dark: np.ndarray, minimum: int) -> np.ndarray:
    out = dark.copy()
    for array, transposed in ((dark, False), (dark.T, True)):
        padded = np.zeros((array.shape[0], array.shape[1] + 2), np.int8)
        padded[:, 1:-1] = array
        edges = np.diff(padded, axis=1)
        for row in range(array.shape[0]):
            for start, end in zip(np.flatnonzero(edges[row] == 1), np.flatnonzero(edges[row] == -1)):
                if end - start >= minimum:
                    if transposed:
                        out[start:end, row] = False
                    else:
                        out[row, start:end] = False
    return out


def missed_ink(dark: np.ndarray, scale: float, boxes: Sequence[Sequence[float]],
               ignored: np.ndarray | None = None) -> list[tuple[float, ...]]:
    ink = _strip_runs(dark, int(RULE_RUN_PT / scale))
    if ignored is not None:
        ink &= ~ignored
    for x0, y0, x1, y1 in boxes:
        ink[max(0, int((y0 - BOX_PAD_PT) / scale)):int((y1 + BOX_PAD_PT) / scale) + 1,
            max(0, int((x0 - BOX_PAD_PT) / scale)):int((x1 + BOX_PAD_PT) / scale) + 1] = False
    pixels = set(zip(*(axis.tolist() for axis in np.nonzero(ink))))
    seen, marks = set(), []
    for seed in sorted(pixels):
        if seed in seen:
            continue
        queue, group = deque([seed]), []
        seen.add(seed)
        while queue:
            y, x = queue.popleft()
            group.append((y, x))
            for dy in range(-JOIN_PX, JOIN_PX + 1):
                for dx in range(-JOIN_PX, JOIN_PX + 1):
                    near = (y + dy, x + dx)
                    if near in pixels and near not in seen:
                        seen.add(near)
                        queue.append(near)
        if len(group) >= MIN_PIXELS:
            ys, xs = [g[0] for g in group], [g[1] for g in group]
            marks.append((min(xs) * scale, min(ys) * scale, (max(xs) + 1) * scale, (max(ys) + 1) * scale))
    return sorted(marks, key=lambda m: (m[1], m[0]))


def superseded(page: dict) -> set[str]:
    ids = {i for region in page["regions"] for i in region.get("supersedes", ())}
    return ids | {o["id"] for region in page["regions"] for o in region["observations"] if o.get("parent_id") in ids}
