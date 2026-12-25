from __future__ import annotations

from collections import deque
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import re
import struct
import tempfile
import zlib
from functools import lru_cache
from difflib import SequenceMatcher
from pathlib import Path
from typing import Mapping, Sequence

import numpy as np

from . import paddle_ocr, pdf_rules, vlm_ocr
from .pdf_rules import PageRules
from .paddle_ocr import OcrRegion, PaddleConfig, PaddleOcr
from .ocr_ink import RULE_RUN_PT, _strip_runs, missed_ink, superseded


def recognize_pdf(path: Path, *, pages: Sequence[int], config: PaddleConfig | None = None,
                  regions: Sequence[OcrRegion] | None = None,
                  retry_regions: Mapping[int, Sequence[OcrRegion]] | None = None) -> dict:
    return paddle_ocr.recognize_pdf(path, pages=pages, config=config or PaddleConfig(),
                                    regions=regions, retry_regions=retry_regions)


RUN_FIELDS = frozenset({"inference_seconds"})


def _content(value):
    if isinstance(value, dict):
        return {k: _content(v) for k, v in value.items() if k not in RUN_FIELDS}
    if isinstance(value, list):
        return [_content(v) for v in value]
    return value


def _timings(pages: list[dict]) -> list[dict]:
    rows = [{"page_number": page["page_number"], "region": region["id"],
             **{k: region[k] for k in RUN_FIELDS if k in region}}
            for page in pages for region in page["regions"]]
    return rows + [{"page_number": page["page_number"], "region": attempt["region_id"], "attempt": attempt["id"],
                    **{k: attempt[k] for k in RUN_FIELDS if k in attempt}}
                   for page in pages for attempt in page.get("attempts", ())]


def _slim(page: dict) -> dict:
    page["attempts"] = [{k: v for k, v in attempt.items() if k not in ("native", "observations")}
                        for attempt in page.get("attempts", ())]
    return page


AREA_PAD_PT = 6.0


DASHED_PT = (5.0, 6.0, 6)


def dashed_rules(dark: np.ndarray, scale: float) -> np.ndarray:
    dash, gap, count = int(DASHED_PT[0] / scale), int(DASHED_PT[1] / scale), DASHED_PT[2]
    out = np.zeros_like(dark)
    padded = np.zeros((dark.shape[0] + 2, dark.shape[1]), np.int8)
    padded[1:-1] = dark
    edges = np.diff(padded, axis=0)
    for x in range(dark.shape[1]):
        runs = list(zip(np.flatnonzero(edges[:, x] == 1), np.flatnonzero(edges[:, x] == -1)))
        chain: list[tuple[int, int]] = []
        for start, end in [*runs, (None, None)]:
            if start is not None and end - start <= dash and (not chain or start - chain[-1][1] <= gap):
                chain.append((start, end))
                continue
            if len(chain) >= count:
                for a, b in chain:
                    out[a:b, max(0, x - 1):x + 2] |= dark[a:b, max(0, x - 1):x + 2]
            chain = [(start, end)] if start is not None and end - start <= dash else []
    return out


DASH_PT = (2.0, 7.0, 2.0)


def _without_dashes(marks: Sequence[Sequence[float]], page: dict) -> list[tuple[float, ...]]:
    amounts = [o["bbox_pdf_pt"] for region in page["regions"] for o in region["observations"]
               if o["kind"] == "region" and o.get("bbox_pdf_pt")
               and ("".join(o["raw_text"].split()) == "円" or UNIT_BELOW.fullmatch("".join(o["raw_text"].split())))]
    low, high, tall = DASH_PT
    return [m for m in marks if not (low <= m[2] - m[0] <= high and m[3] - m[1] <= tall
                                     and any(abs(a[2] - m[2]) <= 4.0 for a in amounts))]


RULE_STEP_PT = (7.0, 2.5, 1.5)


def _without_rule_steps(marks: Sequence[Sequence[float]], rules: PageRules) -> list[Sequence[float]]:
    tall, wide, near = RULE_STEP_PT
    def step(mark: Sequence[float]) -> bool:
        width, height, x, y = mark[2] - mark[0], mark[3] - mark[1], (mark[0] + mark[2]) / 2, (mark[1] + mark[3]) / 2
        return (height <= tall and width >= 2 * height
                and any(mark[1] - near <= r.position <= mark[3] + near and r.covers(x, near) for r in rules.horizontal)) or (
            width <= wide and height >= 2 * width
            and any(mark[0] - near <= r.position <= mark[2] + near and r.covers(y, near) for r in rules.vertical))
    return [mark for mark in marks if not step(mark)]


def ink_areas(marks: Sequence[Sequence[float]], rules: PageRules,
              boxes: Sequence[Sequence[float]] = ()) -> list[tuple[float, float, float, float]]:
    groups: list[list[float]] = []
    for mark in sorted(marks, key=lambda m: (round((m[1] + m[3]) / 8), m[0])):
        middle = (mark[1] + mark[3]) / 2
        last = groups[-1] if groups else None
        if last and abs(middle - (last[1] + last[3]) / 2) < 4 and mark[0] - last[2] < 14 and not any(
                last[2] < r.position < mark[0] and r.covers(middle) for r in rules.vertical):
            groups[-1] = [min(last[0], mark[0]), min(last[1], mark[1]), max(last[2], mark[2]), max(last[3], mark[3])]
        else:
            groups.append(list(mark))
    areas = []
    for x0, y0, x1, y1 in groups:
        middle, half = (y0 + y1) / 2, max(y1 - y0, 10.0) / 2 + 2
        left, right = _cell(x0, x1, middle, rules)
        for box in sorted(boxes, key=lambda b: b[0]):
            if box[1] <= middle <= box[3] and left <= (box[0] + box[2]) / 2 <= right and (
                    -6 <= box[0] - x1 <= 6 or -6 <= x0 - box[2] <= 6):
                x0, x1 = min(x0, box[0]), max(x1, box[2])
        area = (max(0.0, left, x0 - AREA_PAD_PT), max(0.0, middle - half), min(rules.width, right, x1 + AREA_PAD_PT),
                min(rules.height, middle + half))
        if area[0] < area[2] and area[1] < area[3]:
            areas.append(area)
    return areas


def _png(image: np.ndarray, path: Path) -> None:
    height, width = image.shape
    raw = b"".join(b"\x00" + image[row].tobytes() for row in range(height))
    chunk = lambda kind, data: (struct.pack(">I", len(data)) + kind + data
                                + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF))
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def _paddle(config: PaddleConfig) -> PaddleOcr:
    return paddle_ocr.shared_engine(config)


def _renumber(page: dict, number: int) -> None:
    swap = lambda value: f"p{number}:{value[3:]}" if isinstance(value, str) and value.startswith("p1:") else value
    for region in page["regions"]:
        region.pop("attempt_ids", None)
        for o in region["observations"]:
            o.update(id=swap(o["id"]), parent_id=swap(o.get("parent_id")), attempt_id=swap(o.get("attempt_id")),
                     page_number=number)
    page.pop("attempts", None)


def _read_without_rules(path: Path, number: int, config: PaddleConfig, regions: Sequence[OcrRegion],
                        width_pt: float, dashed: bool = False) -> dict:
    clean = _whitened(path, number, config.dpi, dashed)
    with tempfile.TemporaryDirectory() as tmp:
        png = Path(tmp) / "page.png"
        _png(clean, png)
        page = _paddle(config).recognize_image(png, regions=regions, small_regions=True)["pages"][0]
        _renumber(page, number)
    scale = width_pt / clean.shape[1]
    for region in page["regions"]:
        for o in region["observations"]:
            if o.get("bbox_px"):
                o["bbox_pdf_pt"] = [v * scale for v in o["bbox_px"]]
    page["page_number"] = number
    return page


@lru_cache(maxsize=2)
def _whitened(path: Path, number: int, dpi: int, dashed: bool = False) -> np.ndarray:
    image = pdf_rules.render(path, number, dpi)
    dark = image < pdf_rules.DARK
    clean = image.copy()
    rule = dark & ~_strip_runs(dark, int(RULE_RUN_PT * dpi / 72))
    if dashed:
        rule |= dashed_rules(dark, 72 / dpi)
    edge = rule.copy()
    for shift in (1, 2):
        edge[shift:] |= rule[:-shift]
        edge[:-shift] |= rule[shift:]
        edge[:, shift:] |= rule[:, :-shift]
        edge[:, :-shift] |= rule[:, shift:]
    clean[edge] = 255
    clean.setflags(write=False)
    return clean


def _cell(x0: float, x1: float, middle: float, rules: PageRules) -> tuple[float, float]:
    margin = lambda rule: rule.thickness / 2 + 1.5
    left = max([r.position + margin(r) for r in rules.vertical if r.position <= x0 and r.covers(middle)], default=0.0)
    right = min([r.position - margin(r) for r in rules.vertical if r.position >= x1 and r.covers(middle)],
                default=rules.width)
    return left, right


def _covers_mark(box: Sequence[float], marks: Sequence[Sequence[float]]) -> bool:
    return any(max(0.0, min(box[2], m[2]) - max(box[0], m[0])) * max(0.0, min(box[3], m[3]) - max(box[1], m[1]))
               >= 0.5 * (m[2] - m[0]) * (m[3] - m[1]) for m in marks)


def _overlaps(box: Sequence[float], other: Sequence[float]) -> bool:
    width = max(0.0, min(box[2], other[2]) - max(box[0], other[0]))
    height = max(0.0, min(box[3], other[3]) - max(box[1], other[1]))
    return width * height > 0.3 * max((box[2] - box[0]) * (box[3] - box[1]), 1e-9)


def _boxes(page: dict) -> list[list[float]]:
    gone = superseded(page)
    return [o["bbox_pdf_pt"] for region in page["regions"] for o in region["observations"]
            if o.get("bbox_pdf_pt") and o["id"] not in gone]


def _inside(box: Sequence[float], outer: Sequence[float]) -> bool:
    width = max(0.0, min(box[2], outer[2]) - max(box[0], outer[0]))
    height = max(0.0, min(box[3], outer[3]) - max(box[1], outer[1]))
    return width * height >= 0.8 * max((box[2] - box[0]) * (box[3] - box[1]), 1e-9)


def _key(page: int, box: Sequence[float]) -> str:
    return f"{page}:" + ",".join(f"{v:.1f}" for v in box)


UNIT_STACK = re.compile(r"円\s*([△▲]?[0-9][0-9,，.]*)")


def split_unit_stacks(path: Path, page: dict, config: PaddleConfig) -> None:
    number = page["page_number"]
    found = []
    for region in page["regions"]:
        children = {}
        for o in region["observations"]:
            if o["kind"] == "word" and o.get("parent_id"):
                children.setdefault(o["parent_id"], []).append(o)
        for o in region["observations"]:
            box = o.get("bbox_pdf_pt")
            if o["kind"] != "region" or not box or not UNIT_STACK.fullmatch(o["raw_text"].strip()):
                continue
            unit = next((w for w in children.get(o["id"], ()) if w["raw_text"] == "円" and w.get("bbox_pdf_pt")), None)
            if unit and box[3] - unit["bbox_pdf_pt"][3] >= 3.0:
                found.append((o, unit["bbox_pdf_pt"][3]))
    if not found:
        return
    clean = _whitened(path, number, config.dpi)
    scale = config.dpi / 72
    with tempfile.TemporaryDirectory() as tmp:
        files = []
        for index, (o, cut) in enumerate(found):
            x0, _, x1, y1 = o["bbox_pdf_pt"]
            crop = clean[max(0, int((cut - 0.5) * scale)):int((y1 + 1) * scale), max(0, int((x0 - 1) * scale)):int((x1 + 1) * scale)]
            files.append(Path(tmp) / f"{index}.png")
            _png(np.ascontiguousarray(crop), files[-1])
        texts = paddle_ocr.recognize_crops(files, config)
    for index, ((o, cut), text) in enumerate(zip(found, texts)):
        text = "".join(text.split())
        if not AMOUNT.fullmatch(text):
            continue
        x0, y0, x1, y1 = o["bbox_pdf_pt"]
        page["regions"].append({"id": f"unit-{index}", "engine": "PP-OCRv6_small_rec", "supersedes": [o["id"]], "observations": [
            {"id": f"p{number}:unit-{index}:r0", "kind": "region", "parent_id": None, "raw_text": text,
             "bbox_pdf_pt": [round(v, 1) for v in (x0, cut, x1, y1)], "bbox_status": "available"},
            {"id": f"p{number}:unit-{index}:r1", "kind": "region", "parent_id": None, "raw_text": "円",
             "bbox_pdf_pt": [round(v, 1) for v in (x0, y0, x1, cut)], "bbox_status": "available"}]})


UNIT_MARK_PT = 7.5
DASH_MARKS = ("一", "-", "－", "ー", "—", "―")
UNIT_BELOW = re.compile(r"[△▲]?[0-9][0-9,，.]*|[-－ー一]")


def reread_unit_marks(path: Path, page: dict, config: PaddleConfig) -> None:
    number = page["page_number"]
    observations = [o for region in page["regions"] for o in region["observations"]
                    if o["kind"] == "region" and o.get("bbox_pdf_pt") and o["id"] not in superseded(page)]
    amounts = [o["bbox_pdf_pt"] for o in observations if UNIT_BELOW.fullmatch("".join(o["raw_text"].split()))]
    found, stacks = [], []
    for o in observations:
        x0, y0, x1, y1 = o["bbox_pdf_pt"]
        text = "".join(o["raw_text"].split())
        if (len(text) == 1 and text != "円" and x1 - x0 <= UNIT_MARK_PT and y1 - y0 <= UNIT_MARK_PT
                and (any(-1.0 <= a[1] - y1 <= 6.0 and abs(a[2] - x1) <= 3.0 for a in amounts) or text == "1")):
            found.append(o)
        elif (len(text) == 2 and UNIT_BELOW.fullmatch(text[1:]) and not text[0].isdigit() and x1 - x0 <= UNIT_MARK_PT + 1
                and 1.6 * (x1 - x0) <= y1 - y0 <= 2 * UNIT_MARK_PT + 1):
            stacks.append(o)
    if not found and not stacks:
        return
    clean = _whitened(path, number, config.dpi)
    scale = config.dpi / 72
    crops = [o["bbox_pdf_pt"] for o in found]
    for o in stacks:
        x0, y0, x1, y1 = o["bbox_pdf_pt"]
        crops += [[x0, y0, x1, (y0 + y1) / 2], [x0, (y0 + y1) / 2, x1, y1]]
    with tempfile.TemporaryDirectory() as tmp:
        files = []
        for index, (x0, y0, x1, y1) in enumerate(crops):
            crop = clean[max(0, int((y0 - 0.6) * scale)):int((y1 + 0.6) * scale), max(0, int((x0 - 0.6) * scale)):int((x1 + 0.6) * scale)]
            files.append(Path(tmp) / f"{index}.png")
            _png(np.ascontiguousarray(crop), files[-1])
        texts = ["".join(t.split()) for t in paddle_ocr.recognize_crops(files, config)]
    def region(index: int, o: dict, box: Sequence[float], text: str) -> dict:
        return {"id": f"unit-mark-{index}", "engine": "PP-OCRv6_small_rec", "supersedes": [o["id"]], "observations": [
            {"id": f"p{number}:unit-mark-{index}:r0", "kind": "region", "parent_id": None, "raw_text": text,
             "bbox_pdf_pt": [round(v, 1) for v in box], "bbox_status": "available"}]}
    for index, o in enumerate(found):
        if texts[index] == "円" or (texts[index] in DASH_MARKS and "".join(o["raw_text"].split()) == "1"):
            page["regions"].append(region(index, o, o["bbox_pdf_pt"], "円" if texts[index] == "円" else "一"))
    for k, o in enumerate(stacks):
        upper, lower = texts[len(found) + 2 * k], texts[len(found) + 2 * k + 1]
        if upper == "円" and UNIT_BELOW.fullmatch(lower):
            x0, y0, x1, y1 = o["bbox_pdf_pt"]
            middle = (y0 + y1) / 2
            first = region(len(found) + 2 * k, o, [x0, y0, x1, middle], "円")
            second = region(len(found) + 2 * k + 1, o, [x0, middle, x1, y1], lower)
            second["supersedes"] = []
            page["regions"] += [first, second]


MERGED_LINES = 1.7
LINE_GAP_PX = 1
LINE_VALLEY = .2


SPECK_PX = 6


def _without_specks(crop: np.ndarray, level: int = 190) -> np.ndarray:
    dark = crop < level
    seen = np.zeros_like(dark)
    clean = crop.copy()
    height, width = dark.shape
    for y0, x0 in zip(*np.nonzero(dark)):
        if seen[y0, x0]:
            continue
        seen[y0, x0] = True
        queue, group = deque([(y0, x0)]), [(y0, x0)]
        while queue:
            y, x = queue.popleft()
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < height and 0 <= nx < width and dark[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        queue.append((ny, nx))
                        group.append((ny, nx))
        if len(group) <= SPECK_PX:
            for y, x in group:
                clean[y, x] = 255
    return clean


def split_merged_lines(path: Path, page: dict, config: PaddleConfig) -> None:
    number = page["page_number"]
    gone = superseded(page)
    boxes = [(o, o["bbox_pdf_pt"]) for region in page["regions"] for o in region["observations"]
             if o["kind"] == "region" and o.get("bbox_pdf_pt") and o["id"] not in gone]
    plain = lambda o: "".join(o["raw_text"].split())
    heights = sorted(b[3] - b[1] for o, b in boxes if 3 <= len(plain(o)) <= 30 and not re.search(r"[0-9０-９,，.円]", plain(o)))
    if len(heights) < 5:
        return
    usual = heights[len(heights) // 2]
    tall = [(o, b) for o, b in boxes if b[3] - b[1] >= MERGED_LINES * usual and b[2] - b[0] >= 3 * usual
            and 2 <= len(plain(o)) <= 30 and not re.search(r"[0-9０-９,，.円]", plain(o))]
    if not tall:
        return
    clean = _whitened(path, number, config.dpi)
    scale = config.dpi / 72
    plans, tops = [], []
    for o, (x0, y0, x1, y1) in tall:
        top, bottom, left, right = (max(0, int(y0 * scale)), int(y1 * scale) + 1, max(0, int((x0 - 0.3) * scale)),
                                    int((x1 + 0.3) * scale) + 1)
        window = clean[top:bottom, left:right].copy()
        for other, (ox0, oy0, ox1, oy1) in boxes:
            if other is not o and ox0 < x1 and ox1 > x0 and oy0 < y1 and oy1 > y0:
                window[max(0, int(oy0 * scale) - top):max(0, int(oy1 * scale) + 1 - top),
                       max(0, int(ox0 * scale) - left):max(0, int(ox1 * scale) + 1 - left)] = 255
        ink = window < 190
        counts = ink.sum(axis=1)
        rows = counts > LINE_VALLEY * np.percentile(counts, 90)
        cuts, start = [], None
        for index, row in enumerate(rows):
            if row and start is None:
                start = index
            if not row and start is not None:
                cuts.append((start, index))
                start = None
        if start is not None:
            cuts.append((start, len(rows)))
        lines = []
        for first, last in cuts:
            if lines and first - lines[-1][1] < LINE_GAP_PX:
                lines[-1] = (lines[-1][0], last)
            else:
                lines.append((first, last))
        lines = [line for line in lines if line[1] - line[0] >= 0.4 * usual * scale]
        if len(lines) < 2 or any(line[1] - line[0] > 1.6 * usual * scale for line in lines):
            continue
        parts = []
        for first, last in lines:
            columns = np.flatnonzero(ink[first:last].any(axis=0))
            parts.append((top + first, top + last, left + int(columns[0]), left + int(columns[-1]) + 1))
        plans.append((o, parts, window))
        tops.append((top, left))
    if not plans:
        return
    with tempfile.TemporaryDirectory() as tmp:
        files = []
        for index, (o, parts, window) in enumerate(plans):
            for k, (a, b, c, d) in enumerate(parts):
                files.append(Path(tmp) / f"{index}-{k}.png")
                origin = tops[index]
                crop = window[max(0, a - origin[0] - 2):b - origin[0] + 2, max(0, c - origin[1] - 2):d - origin[1] + 2]
                _png(np.ascontiguousarray(_without_specks(crop)), files[-1])
        texts = ["".join(t.split()).lstrip("。、°.,・") for t in paddle_ocr.recognize_crops(files, config)]
    cursor = 0
    for index, (o, parts, _) in enumerate(plans):
        read = texts[cursor:cursor + len(parts)]
        cursor += len(parts)
        if not all(read):
            continue
        page["regions"].append({"id": f"lines-{index}", "engine": "PP-OCRv6_small_rec", "supersedes": [o["id"]], "observations": [
            {"id": f"p{number}:lines-{index}:r{k}", "kind": "region", "parent_id": None, "raw_text": text,
             "bbox_pdf_pt": [round(v, 1) for v in (c / scale, a / scale, d / scale, b / scale)], "bbox_status": "available"}
            for k, (text, (a, b, c, d)) in enumerate(zip(read, parts))]})


HEAD_COUNT = re.compile(r"(.*[^0-9,，.\s])\s*([0-9]{1,5}人)")


def split_head_counts(page: dict) -> None:
    number, gone = page["page_number"], superseded(page)
    found = []
    for region in page["regions"]:
        for o in region["observations"]:
            matched = HEAD_COUNT.fullmatch(o["raw_text"].strip()) if o["kind"] == "region" and o["id"] not in gone else None
            words = sorted((c for c in region["observations"] if c.get("parent_id") == o["id"] and c["kind"] == "word"
                            and c.get("bbox_pdf_pt")), key=lambda c: c["bbox_pdf_pt"][0])
            digits = next((k for k, c in enumerate(words) if k and c["raw_text"].strip() == matched[2][:-1]), None) if matched else None
            if digits is None:
                continue
            before, first = words[digits - 1]["bbox_pdf_pt"], words[digits]["bbox_pdf_pt"]
            if first[0] - before[2] < .4 * (first[3] - first[1]):
                continue
            x0, y0, x1, y1 = o["bbox_pdf_pt"]
            found.append((o["id"], ((matched[1], [x0, y0, before[2], y1]), (matched[2], [first[0], y0, x1, y1]))))
    for index, (origin, parts) in enumerate(found):
        page["regions"].append({"id": f"head-counts-{index}", "engine": "split", "supersedes": [origin], "observations": [
            {"id": f"p{number}:head-counts-{index}:r{k}", "kind": "region", "parent_id": None, "raw_text": text,
             "bbox_pdf_pt": box, "bbox_status": "available"} for k, (text, box) in enumerate(parts)]})


INK_LEVEL = 200
SPACED_GAP = .35
KEPT_GAP = .2
STACKED_LINES = 1.5
CODE_WIDTH = 1.2


def _runs_of(filled: np.ndarray, gap: int = 1) -> list[tuple[int, int]]:
    runs: list[tuple[int, int]] = []
    for index in np.flatnonzero(filled).tolist():
        if runs and index - runs[-1][1] < gap:
            runs[-1] = (runs[-1][0], index + 1)
        else:
            runs.append((index, index + 1))
    return runs


def tightened(line: np.ndarray, height: int) -> np.ndarray:
    runs = _runs_of((line < INK_LEVEL).any(axis=0))
    kept = np.full((line.shape[0], max(1, round(height * KEPT_GAP))), 255, dtype=line.dtype)
    parts: list[np.ndarray] = []
    for index, (start, end) in enumerate(runs):
        if index:
            before = runs[index - 1][1]
            parts.append(kept if start - before > height * SPACED_GAP else line[:, before:start])
        parts.append(line[:, start:end])
    return np.pad(np.hstack(parts), 4, constant_values=255) if parts else line


def ink_lines(ink: np.ndarray, usual: float) -> list[tuple[int, int, int, int, bool]]:
    found, codes = [], []
    for top, bottom in _runs_of(ink.any(axis=1), 2):
        if bottom - top < .4 * usual:
            continue
        block = ink[top:bottom]
        cuts = []
        if bottom - top > STACKED_LINES * usual:
            columns = _runs_of(block.any(axis=0), 2)
            for (_, last), (name, _) in zip(columns, columns[1:]):
                if last - columns[0][0] > CODE_WIDTH * usual:
                    break
                rest = [r for r in _runs_of(block[:, last:].any(axis=1), 2) if r[1] - r[0] >= .4 * usual]
                if len(rest) > 1 and max(b - a for a, b in rest) <= STACKED_LINES * usual:
                    cuts.append((name - last, last, name, rest))
        if not cuts:
            found.append((top, bottom, 0, ink.shape[1], True))
            continue
        _, last, name, rest = max(cuts, key=lambda cut: cut[0])
        rows, before = (np.flatnonzero(block[:, :last].any(axis=axis)) for axis in (1, 0))
        codes.append((top + int(rows[0]), top + int(rows[-1]) + 1, int(before[0]), name, False))
        found.extend((top + a, top + b, last, ink.shape[1], False) for a, b in rest)
    lines = []
    for top, bottom, x0, x1, alone in found:
        columns = np.flatnonzero(ink[top:bottom, x0:x1].any(axis=0))
        lines.append((top, bottom, x0 + int(columns[0]), x0 + int(columns[-1]) + 1, alone))
    return sorted([*lines, *codes])


def numbered_parts(text: str, ink: np.ndarray, box: tuple[int, int, int, int]) -> list[tuple[str, tuple[int, int, int, int]]]:
    numbered = re.fullmatch(r"([0-9]{1,2})([^0-9,，.].*)", text)
    runs = _runs_of(ink.any(axis=0))
    if numbered is None or len(runs) <= len(numbered[1]):
        return [(text, box)]
    x0, y0, x1, y1 = box
    name = x0 + runs[len(numbered[1])][0]
    return [(numbered[1], (x0, y0, name, y1)), (numbered[2], (name, y0, x1, y1))]


def read_ink_lines(path: Path, page: dict, config: PaddleConfig, regions: Sequence[Mapping]) -> list[list[float]]:
    number, read_areas = page["page_number"], []
    rules = pdf_rules.detect(path, number, dark=INK_LEVEL)
    clean, scale = _whitened(path, number, config.dpi), config.dpi / 72
    for region in regions:
        x0, _, x1, _ = (v * rules.width for v in region["bbox_normalized"])
        columns = [r for r in rules.vertical if x0 - 4 <= r.position <= x1 + 4]
        if len({round(r.position / 8) for r in columns}) < 2:
            continue
        left, right = min(r.position for r in columns), max(r.position for r in columns)
        top, bottom = min(r.start for r in columns), max(r.end for r in columns)
        edges = [[r for r in columns if abs(r.position - x) < 3] for x in (left, right)]
        ruled = lambda y: all(any(r.covers(y) for r in edge) for edge in edges)
        a, b, c, d = (round(v * scale) for v in (top, bottom, left + 1.2, right - 1.2))
        window = _without_specks(clean[a:b, c:d])
        ink = window < INK_LEVEL
        heights = sorted(y1 - y0 for y0, y1 in _runs_of(ink[:, ink.shape[1] // 3:].any(axis=1), 2) if y1 - y0 >= 5 * scale)
        if not heights:
            continue
        usual = heights[len(heights) // 2]
        lines = [line for line in ink_lines(ink, usual) if ruled((2 * a + line[0] + line[1]) / 2 / scale)]
        with tempfile.TemporaryDirectory() as tmp:
            files = []
            for index, (y0, y1, l, r, _) in enumerate(lines):
                files.append(Path(tmp) / f"{index}.png")
                _png(np.ascontiguousarray(tightened(window[y0:y1, l:r], usual)), files[-1])
            texts = ["".join(t.split()) for t in paddle_ocr.recognize_crops(files, config)]
        gone = superseded(page)
        inside = [o["id"] for other in page["regions"] for o in other["observations"]
                  if o["kind"] == "region" and o.get("bbox_pdf_pt") and o["id"] not in gone
                  and min(right, o["bbox_pdf_pt"][2]) - max(left, o["bbox_pdf_pt"][0]) > 3
                  and ruled((o["bbox_pdf_pt"][1] + o["bbox_pdf_pt"][3]) / 2)]
        read = [part for text, (y0, y1, l, r, alone) in zip(texts, lines) if text
                for part in (numbered_parts(text, ink[y0:y1, l:r], (l, y0, r, y1)) if alone else [(text, (l, y0, r, y1))])]
        page["regions"].append({"id": f"ink-lines-{region['id']}", "engine": config.recognition_model_name, "supersedes": inside,
                                "observations": [
            {"id": f"p{number}:ink-lines-{region['id']}:r{k}", "kind": "region", "parent_id": None, "raw_text": text,
             "bbox_pdf_pt": [round(v / scale, 1) for v in (c + l, a + y0, c + r, a + y1)], "bbox_status": "available"}
            for k, (text, (l, y0, r, y1)) in enumerate(read)]})
        page.setdefault("unread_ink", []).extend(
            [round(v / scale, 1) for v in (c + l, a + y0, c + r, a + y1)] for text, (y0, y1, l, r, _) in zip(texts, lines) if not text)
        if not page["unread_ink"]:
            del page["unread_ink"]
        read_areas.extend([left, max(x.start, y.start), right, min(x.end, y.end)] for x in edges[0] for y in edges[1]
                          if max(x.start, y.start) < min(x.end, y.end))
    return read_areas


SEAM_COVER_PT = 2.0


def settle_seams(page: dict) -> dict:
    boxes_px = [box for attempt in page.get("attempts", ()) for box in attempt.get("seam_dropped_boxes_px", ())]
    if not boxes_px:
        return page
    factor = page["displayed_pdf_size_pt"][0] / page["image_width"]
    unread = [list(area) for area in page.get("unread_ink", ())]
    seams = [list(area) for area in page.get("unread_seams", ())]
    for box in ([v * factor for v in b] for b in boxes_px):
        middle = (box[1] + box[3]) / 2
        found = [(region, o) for region in page["regions"] for o in region["observations"]
                 if o["kind"] == "region" and o.get("bbox_pdf_pt") and o["bbox_pdf_pt"][1] <= middle <= o["bbox_pdf_pt"][3]
                 and o["bbox_pdf_pt"][0] < box[2] and o["bbox_pdf_pt"][2] > box[0]]
        if any(o["bbox_pdf_pt"][0] <= box[0] + SEAM_COVER_PT and o["bbox_pdf_pt"][2] >= box[2] - SEAM_COVER_PT for _, o in found):
            continue
        taken = {o["id"] for region, o in found if region["id"].startswith(("ink-", "vlm-", "line-"))}
        for region in page["regions"]:
            region["observations"] = [o for o in region["observations"]
                                      if o["id"] not in taken and o.get("parent_id") not in taken]
        page["regions"] = [r for r in page["regions"] if r["observations"] or not r["id"].startswith(("ink-", "vlm-", "line-"))]
        area = [round(v, 1) for v in box]
        if area not in unread:
            unread.append(area)
        if area not in seams:
            seams.append(area)
    if unread:
        page["unread_ink"] = unread
    if seams:
        page["unread_seams"] = seams
    return page


def _join_overlapping_rereads(page: dict) -> None:
    rereads = [(region, region["observations"][0]) for region in page["regions"] if region["id"].startswith("ink-")
               and len([o for o in region["observations"] if o["kind"] == "region"]) == 1
               and region["observations"][0]["kind"] == "region" and region["observations"][0].get("bbox_pdf_pt")]
    dropped = set()
    for (left, a), (right, b) in ((x, y) for x in rereads for y in rereads if x[0] is not y[0]):
        if id(left) in dropped or id(right) in dropped:
            continue
        p, q = a["bbox_pdf_pt"], b["bbox_pdf_pt"]
        if not (p[0] <= q[0] and p[2] <= q[2] and min(p[3], q[3]) - max(p[1], q[1]) >= 0.5 * min(p[3] - p[1], q[3] - q[1])
                and min(p[2], q[2]) - max(p[0], q[0]) > 0):
            continue
        first, second = "".join(a["raw_text"].split()), "".join(b["raw_text"].split())
        shared = next((n for n in range(min(len(first), len(second)), 1, -1) if first.endswith(second[:n])), 0)
        if not shared:
            continue
        a["raw_text"] = first + second[shared:]
        a["bbox_pdf_pt"] = [min(p[0], q[0]), min(p[1], q[1]), max(p[2], q[2]), max(p[3], q[3])]
        left["observations"] = [a]
        if right.get("supersedes"):
            left["supersedes"] = sorted({*left.get("supersedes", ()), *right["supersedes"]})
        dropped.add(id(right))
    page["regions"] = [region for region in page["regions"] if id(region) not in dropped]


def _read_lines(path: Path, number: int, config: PaddleConfig, page: dict, rest: Sequence[Sequence[float]],
                rules: PageRules, dashed: bool) -> None:
    lines = [_line(area, rules) for area in rest]
    regions = [OcrRegion(f"line-{i}", (b[0] / rules.width, b[1] / rules.height, b[2] / rules.width, b[3] / rules.height))
               for i, b in enumerate(lines)]
    read = {region["id"]: region for region in _read_without_rules(path, number, config, regions, rules.width, dashed)["regions"]}
    added = []
    for index, (area, line) in enumerate(zip(rest, lines)):
        found = sorted((o for o in read.get(f"line-{index}", {}).get("observations", ())
                        if o["kind"] == "region" and o.get("bbox_pdf_pt")), key=lambda o: o["bbox_pdf_pt"][0])
        text = _fill(" ".join(o["raw_text"] for o in found), _tokens(page, line), area) if found else None
        if not text or text == vlm_ocr.UNREADABLE:
            continue
        added.append({"id": f"line-{index}", "engine": config.recognition_model_name, "observations": [
            {"id": f"p{number}:line-{index}:r0", "kind": "region", "parent_id": None, "raw_text": text,
             "bbox_pdf_pt": [round(v, 1) for v in area], "bbox_status": "available"}]})
    page["regions"].extend(added)


def supplement(path: Path, page: dict, config: PaddleConfig, previous: Mapping[str, str], *,
               vlm_fallback: bool = True, ink_dark: int = pdf_rules.DARK, unit_marks: bool = False,
               merged_lines: bool = False, rule_steps: bool = False, dashed: bool = False,
               letterspaced_names: bool = False, line_regions: Sequence[Mapping] = (), head_counts: bool = False) -> dict:
    return settle_seams(_supplement(path, page, config, previous, vlm_fallback=vlm_fallback, ink_dark=ink_dark,
                                    unit_marks=unit_marks, merged_lines=merged_lines, rule_steps=rule_steps,
                                    dashed=dashed, letterspaced_names=letterspaced_names, line_regions=line_regions,
                                    head_counts=head_counts))


def _supplement(path: Path, page: dict, config: PaddleConfig, previous: Mapping[str, str], *,
                vlm_fallback: bool = True, ink_dark: int = pdf_rules.DARK, unit_marks: bool = False,
                merged_lines: bool = False, rule_steps: bool = False, dashed: bool = False,
                letterspaced_names: bool = False, line_regions: Sequence[Mapping] = (), head_counts: bool = False) -> dict:
    number = page["page_number"]
    split_unit_stacks(path, page, config)
    read_areas = read_ink_lines(path, page, config, line_regions) if line_regions else []
    if head_counts:
        split_head_counts(page)
    if unit_marks:
        reread_unit_marks(path, page, config)
    if merged_lines:
        split_merged_lines(path, page, config)
    rules = pdf_rules.detect(path, number, dark=INK_LEVEL if line_regions else pdf_rules.DARK)
    image = pdf_rules.render(path, number)
    dark, scale = image < ink_dark, rules.width / image.shape[1]
    dashes = dashed_rules(dark, scale) if dashed else None
    missed = (lambda: _without_dashes(missed_ink(dark, scale, _boxes(page) + read_areas, dashes), page)) if ink_dark != pdf_rules.DARK \
        else (lambda: missed_ink(dark, scale, _boxes(page) + read_areas, dashes))
    if rule_steps:
        unstepped = missed
        missed = lambda: _without_rule_steps(unstepped(), rules)
    marks = missed()
    if not marks:
        return page
    areas = ink_areas(marks, rules, _boxes(page))
    regions = [OcrRegion(f"ink-{i}", (a[0] / rules.width, a[1] / rules.height, a[2] / rules.width, a[3] / rules.height))
               for i, a in enumerate(areas)]
    read = _read_without_rules(path, number, config, regions, rules.width, dashed)
    gone = superseded(page)
    existing = [(o["id"], o["bbox_pdf_pt"]) for region in page["regions"] for o in region["observations"]
                if o["kind"] == "region" and o.get("bbox_pdf_pt") and o["id"] not in gone]
    for region in read["regions"]:
        kept, replaced = set(), set()
        for o in region["observations"]:
            box = o.get("bbox_pdf_pt")
            if o["kind"] != "region" or not box or not _covers_mark(box, marks):
                continue
            inside = {key for key, other in existing if _inside(other, box)}
            if any(_overlaps(other, box) or _overlaps(box, other) for key, other in existing if key not in inside):
                continue
            o["raw_text"] = _balanced(o["raw_text"], _tokens(page, _line(box, rules)))
            if not _well_formed(o["raw_text"]):
                continue
            kept.add(o["id"])
            replaced |= inside
        region["observations"] = [o for o in region["observations"] if o["id"] in kept or o.get("parent_id") in kept]
        if region["observations"]:
            if replaced:
                region["supersedes"] = sorted(replaced)
            page["regions"].append(region)
    if letterspaced_names:
        _join_overlapping_rereads(page)
    _read_zeros(path, number, config, page, missed())
    rest = ink_areas(missed(), rules)
    if letterspaced_names and rest:
        _read_lines(path, number, config, page, rest, rules, dashed)
        rest = ink_areas(missed(), rules)
    if not vlm_fallback:
        if rest:
            page['unread_ink'] = page.get('unread_ink', []) + [[round(v, 1) for v in area] for area in rest]
        return page
    keys = [_key(number, area) for area in rest]
    lines = {key: _line(area, rules) for area, key in zip(rest, keys)}
    asked = [key for key in keys if key not in previous]
    def ask(key: str) -> str | None:
        try:
            return vlm_ocr.read(path, number, lines[key], margin=2.0)
        except RuntimeError:
            return None
    with ThreadPoolExecutor(4) as pool:
        answers = dict(zip(asked, pool.map(ask, asked)))
    unread, failed, added = [], [], []
    for index, (area, key) in enumerate(zip(rest, keys)):
        if key in previous:
            text = previous[key]
        elif answers[key] is None:
            failed.append([round(v, 1) for v in area])
            continue
        else:
            text = _fill(answers[key], _tokens(page, lines[key]), area) or vlm_ocr.UNREADABLE
        if text == vlm_ocr.UNREADABLE:
            unread.append([round(v, 1) for v in area])
            continue
        added.append({"id": f"vlm-{index}", "engine": vlm_ocr.MODEL, "observations": [
            {"id": f"p{number}:vlm-{index}:r0", "kind": "region", "parent_id": None, "raw_text": text,
             "bbox_pdf_pt": [round(v, 1) for v in area], "bbox_status": "available"}]})
    page["regions"].extend(added)
    if unread:
        page["unread_ink"] = page.get("unread_ink", []) + unread
    if failed:
        page["vlm_failed"] = failed
    return page


NUMERIC = re.compile(r"[0-9,，.△▲()（）\s]+")
AMOUNT = re.compile(r"[（(]?\s*[△▲]?[0-9]{1,3}(?:[,，][0-9]{3})*\s*[)）]?")


def _well_formed(text: str) -> bool:
    return not NUMERIC.fullmatch(text) or AMOUNT.fullmatch(text.strip()) is not None


def _balanced(text: str, tokens: Sequence[tuple[str, Sequence[float]]]) -> str:
    line = text + "".join(t for t, _ in tokens)
    if text.rstrip()[-1:] in ")）" and not any(c in line for c in "(（"):
        return text.rstrip()[:-1].rstrip()
    return text


def _zero_shaped(mark: Sequence[float]) -> bool:
    return 1.0 <= mark[2] - mark[0] <= 6.5 and 3.5 <= mark[3] - mark[1] <= 9.0


def _read_zeros(path: Path, number: int, config: PaddleConfig, page: dict, marks: Sequence[Sequence[float]]) -> None:
    shaped = [m for m in marks if _zero_shaped(m)]
    if not shaped:
        return
    clean = _whitened(path, number, config.dpi)
    scale = config.dpi / 72
    with tempfile.TemporaryDirectory() as tmp:
        files = []
        for index, (x0, y0, x1, y1) in enumerate(shaped):
            crop = clean[max(0, int((y0 - 2) * scale)):int((y1 + 2) * scale),
                         max(0, int((x0 - 2) * scale)):int((x1 + 2) * scale)]
            files.append(Path(tmp) / f"{index}.png")
            _png(np.ascontiguousarray(crop), files[-1])
        texts = paddle_ocr.recognize_crops(files, config)
    for index, (mark, text) in enumerate(zip(shaped, texts)):
        text = "".join(text.split())
        if re.fullmatch(r"[0-9]", text):
            page["regions"].append({"id": f"digit-{index}", "engine": "PP-OCRv6_small_rec", "observations": [
                {"id": f"p{number}:digit-{index}:r0", "kind": "region", "parent_id": None, "raw_text": text,
                 "bbox_pdf_pt": [round(v, 1) for v in mark], "bbox_status": "available"}]})


def _line(area: Sequence[float], rules: PageRules) -> tuple[float, float, float, float]:
    left, right = _cell(area[0], area[2], (area[1] + area[3]) / 2, rules)
    return (left, area[1], right, area[3])


def _tokens(page: dict, line: Sequence[float]) -> list[tuple[str, list[float]]]:
    found, gone = [], superseded(page)
    for region in page["regions"]:
        for o in region["observations"]:
            box = o.get("bbox_pdf_pt")
            if o["kind"] == "region" and o["id"] not in gone and box and line[0] <= (box[0] + box[2]) / 2 <= line[2] \
                    and line[1] <= (box[1] + box[3]) / 2 <= line[3]:
                found.append(("".join(o["raw_text"].split()), box))
    return sorted(found, key=lambda item: item[1][0])


def _fill(answer: str, tokens: Sequence[tuple[str, Sequence[float]]], area: Sequence[float]) -> str | None:
    reading = "".join(answer.split())
    if not reading or reading == vlm_ocr.UNREADABLE:
        return None
    observed = "".join(text for text, _ in tokens)
    if not observed:
        return "一" + reading[1:] if reading[:1] in DASHES and len(reading) > 1 else reading
    owners = [box for text, box in tokens for _ in text]
    changes = [op for op in SequenceMatcher(None, observed, reading, autojunk=False).get_opcodes() if op[0] != "equal"]
    if len(changes) != 1 or changes[0][0] != "insert":
        return None
    _, at, _, start, end = changes[0]
    centre = (area[0] + area[2]) / 2
    if at > 0 and (owners[at - 1][0] + owners[at - 1][2]) / 2 > centre:
        return None
    if at < len(owners) and (owners[at][0] + owners[at][2]) / 2 < centre:
        return None
    inserted = reading[start:end]
    if inserted[:1] in DASHES and (at == 0 or not _kana(observed[at - 1])):
        inserted = "一" + inserted[1:]
    return inserted


DASHES = "ー―‐－—─"


def _kana(char: str) -> bool:
    return "\u3041" <= char <= "\u30fa"


def _vlm_identity() -> dict:
    return {"model": vlm_ocr.MODEL, "prompt_sha256": hashlib.sha256(vlm_ocr.TEXT_PROMPT.encode()).hexdigest(),
            "read": "cell-line-minus-ocr-v7", "digits": "PP-OCRv6_small_rec"}


def _pinned_answers(observation: Mapping | None) -> dict[str, str]:
    answers = {}
    if not observation or observation.get("vlm") != _vlm_identity():
        return answers
    for page in observation.get("pages", []):
        for region in page["regions"]:
            if region["id"].startswith("vlm-"):
                item = region["observations"][0]
                answers[_key(page["page_number"], item["bbox_pdf_pt"])] = item["raw_text"]
        for area in page.get("unread_ink", []):
            answers[_key(page["page_number"], area)] = vlm_ocr.UNREADABLE
    return answers


def acquire(path: Path, request: Mapping, previous: Mapping | None = None) -> tuple[bytes, dict]:
    if request.get("engine") != "paddle":
        raise ValueError("OCR inputs are acquired with Paddle")
    config = PaddleConfig(**request.get("config", {}))
    path = Path(path)
    regions = [OcrRegion(r["id"], tuple(r["bbox_normalized"])) for r in request["regions"]] \
        if "regions" in request else None
    result = recognize_pdf(path, pages=request["pages"], config=config, regions=regions)
    empty = [page["page_number"] for page in result["pages"]
             if not any(region["observations"] for region in page["regions"])]
    if empty and (not request.get("allow_blank") or len(empty) == len(result["pages"])):
        raise ValueError(f"OCR returned no text for pages {empty}")
    result["pages"] = [_slim(page) for page in result["pages"]]
    pinned = _pinned_answers(previous)
    result["pages"] = [supplement(path, page, config, pinned, vlm_fallback=request.get('vlm_fallback', True),
                          ink_dark=request.get('ink_dark', pdf_rules.DARK), unit_marks=bool(request.get('unit_marks')),
                          rule_steps=bool(request.get('rule_steps')), dashed=bool(request.get('dashed_rules')),
                          merged_lines=bool(request.get('merged_lines')), letterspaced_names=bool(request.get('letterspaced_names')),
                          line_regions=request.get('ink_lines', ()),
                          head_counts=bool(request.get('head_counts')))
                       for page in result["pages"]]
    observation = {"schema_version": 1, "request": dict(request), "vlm": _vlm_identity(),
                   "origin": {k: result["origin"][k] for k in ("sha256", "bytes")},
                   "pages": _content(result["pages"])}
    observation["render"] = {"pdf_renderer": config.pdf_renderer, "dpi": config.dpi}
    data = json.dumps(observation, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False).encode()
    run = {"schema_version": 1, "observation_sha256": hashlib.sha256(data).hexdigest(),
           "origin_path": result["origin"]["path"], "engine": result["engine"], "renderer": result.get("renderer"),
           "timings": _timings(result["pages"])}
    return data, run


def recognize_image(path: Path, *, config: PaddleConfig | None = None,
                    regions: Sequence[OcrRegion] | None = None,
                    retry_regions: Sequence[OcrRegion] = ()) -> dict:
    return paddle_ocr.recognize_image(path, config=config or PaddleConfig(),
                                      regions=regions, retry_regions=retry_regions)
