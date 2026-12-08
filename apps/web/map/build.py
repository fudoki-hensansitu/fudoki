from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import pathlib
import urllib.request
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent.parent
OUT = ROOT / "apps" / "web" / "map" / "tokyo.geojson"
JURISDICTIONS = ROOT / "packages" / "jurisdictions" / "jurisdictions.json"
UA = "fudoki/0.1 (+https://github.com/fudoki-hensansitu/fudoki)"

URL = "https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2026/N03-20260101_13_GML.zip"
SHA256 = "94f10b26256566db970dd74b09d614f059c1e8a432f9244ac9c4add76c32ff16"
ENTRY = "N03-20260101_13.geojson"

ISLAND_CODES = frozenset({
    "133612",
    "133621",
    "133639",
    "133647",
    "133817",
    "133825",
    "134015",
    "134023",
    "134210",
})

SIMPLIFY_TOLERANCE_DEG = 0.0005

COORD_DECIMALS = 4


def _perpendicular_distance(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    (x, y), (ax, ay), (bx, by) = p, a, b
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return ((x - ax) ** 2 + (y - ay) ** 2) ** 0.5
    t = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)
    px, py = ax + t * dx, ay + t * dy
    return ((x - px) ** 2 + (y - py) ** 2) ** 0.5


def _rdp(points: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(points) < 3:
        return list(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        i0, i1 = stack.pop()
        a, b = points[i0], points[i1]
        dmax, idx = -1.0, -1
        for i in range(i0 + 1, i1):
            d = _perpendicular_distance(points[i], a, b)
            if d > dmax:
                dmax, idx = d, i
        if dmax > eps:
            keep[idx] = True
            stack.append((i0, idx))
            stack.append((idx, i1))
    return [p for p, k in zip(points, keep) if k]


def _bbox_ring(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    a, b, c, d = (min(xs), min(ys)), (max(xs), min(ys)), (max(xs), max(ys)), (min(xs), max(ys))
    return [a, b, c, d, a]


def _simplify_ring(ring: list[list[float]], eps: float) -> list[list[float]]:
    pts = [tuple(p) for p in ring[:-1]]
    n = len(pts)
    if n <= 4:
        return ring
    mid = n // 2
    chain_a = pts[0:mid + 1]
    chain_b = pts[mid:] + [pts[0]]
    sa = _rdp(chain_a, eps)
    sb = _rdp(chain_b, eps)
    merged = sa[:-1] + sb[:-1] + [sa[0]]
    if len(merged) < 4:
        merged = _bbox_ring(pts)
    return [[round(x, COORD_DECIMALS), round(y, COORD_DECIMALS)] for x, y in merged]


def _extract_geojson(zip_bytes: bytes) -> dict:
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        with zf.open(ENTRY) as f:
            return json.load(f)


def main_tokyo() -> None:
    master = json.loads(JURISDICTIONS.read_text(encoding="utf-8"))["jurisdictions"]
    jurisdictions = {code: entry for code, entry in master.items() if code.startswith("13") and code[2:5] != "000"}
    if not jurisdictions:
        raise RuntimeError("自治体マスタに東京都（13…）の自治体が無い")
    code5_to_code6 = {code6[:5]: code6 for code6 in jurisdictions}
    if len(code5_to_code6) != len(jurisdictions):
        raise RuntimeError("5桁プレフィクスが重複する自治体コードがある")

    with urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": UA}), timeout=120) as response:
        body = response.read()
    digest = hashlib.sha256(body).hexdigest()
    if digest != SHA256:
        raise RuntimeError(
            f"原文の SHA-256 が変わっている（{digest}）。"
            "国土数値情報 N03 が更新された可能性がある。中身を確認したうえで "
            "URL と SHA256 を更新すること"
        )
    src = _extract_geojson(body)

    grouped: dict[str, list] = {}
    for feature in src["features"]:
        code5 = feature["properties"]["N03_007"]
        code6 = code5_to_code6.get(code5)
        if code6 is None:
            continue
        geom = feature["geometry"]
        polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        grouped.setdefault(code6, []).extend(polys)

    missing = set(jurisdictions) - set(grouped)
    if missing:
        raise RuntimeError(
            f"東京都 {len(jurisdictions)} 自治体のうち {len(missing)} 自治体が N03 に見つからない: {sorted(missing)}。"
            "母集団が欠けたまま出力しない"
        )

    unknown_islands = ISLAND_CODES - set(jurisdictions)
    if unknown_islands:
        raise RuntimeError(
            f"ISLAND_CODES に jurisdictions.json へ無い自治体コードがある: {sorted(unknown_islands)}"
        )

    features = []
    for code6 in sorted(jurisdictions):
        simplified_polys = [
            [_simplify_ring(ring, SIMPLIFY_TOLERANCE_DEG) for ring in poly]
            for poly in grouped[code6]
        ]
        features.append({
            "type": "Feature",
            "properties": {
                "code": code6,
                "name": jurisdictions[code6]["name"],
                "island": code6 in ISLAND_CODES,
            },
            "geometry": {"type": "MultiPolygon", "coordinates": simplified_polys},
        })

    _verify_rings(features)

    fc = {"type": "FeatureCollection", "features": features}
    encoded = json.dumps(fc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    OUT.write_bytes(encoded)
    print(f"ok  {len(features)} 自治体  {len(encoded) / 1024:.1f} KB  -> {OUT}")


def _verify_rings(features: list[dict]) -> None:
    problems: list[str] = []
    for f in features:
        code = f["properties"]["code"]
        for poly in f["geometry"]["coordinates"]:
            for ring in poly:
                if len(ring) < 4:
                    problems.append(f"{code}: 点が {len(ring)} しかないリング")
                elif ring[0] != ring[-1]:
                    problems.append(f"{code}: 閉じていないリング")
                elif any(not math.isfinite(v) for pt in ring for v in pt):
                    problems.append(f"{code}: 有限でない座標")
    if problems:
        raise RuntimeError("簡略化後のリングが不正: " + "; ".join(problems[:10]))


OTHER_PREFECTURES = {
    "28": {
        "url": "https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2026/N03-20260101_28_GML.zip",
        "sha256": "277f2784d46ff8909139ae5db24bc25351bc5c78632e8206971a472d9aa56796",
        "entry": "N03-20260101_28.geojson",
        "out": "hyogo.geojson",
    },
}


def check_digit(code5: str) -> str:
    r = sum(int(d) * w for d, w in zip(code5, (6, 5, 4, 3, 2))) % 11
    return str((11 - r) % 10)


def main_prefecture(pref: str) -> None:
    src_def = OTHER_PREFECTURES[pref]
    master = json.loads(JURISDICTIONS.read_text(encoding="utf-8"))["jurisdictions"]
    with urllib.request.urlopen(urllib.request.Request(src_def["url"], headers={"User-Agent": UA}), timeout=120) as response:
        body = response.read()
    digest = hashlib.sha256(body).hexdigest()
    if digest != src_def["sha256"]:
        raise RuntimeError(f"原文の SHA-256 が変わっている（{digest}）。中身を確認したうえで URL と SHA256 を更新すること")
    with zipfile.ZipFile(io.BytesIO(body)) as zf, zf.open(src_def["entry"]) as f:
        src = json.load(f)

    grouped: dict[str, list] = {}
    names: dict[str, str] = {}
    for feature in src["features"]:
        p = feature["properties"]
        code5 = p["N03_007"]
        if not code5 or code5[2:] == "000":
            continue
        city, ward = p.get("N03_004"), p.get("N03_005")
        name = city
        if ward:
            code5 = code5[:3] + "00"
        code6 = code5 + check_digit(code5)
        names[code6] = name
        geom = feature["geometry"]
        polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        grouped.setdefault(code6, []).extend(polys)

    covered = {code for code in master if code.startswith(pref) and code[2:5] != "000"}
    missing = covered - set(grouped)
    if missing:
        raise RuntimeError(f"マスタの自治体が N03 から組んだコードに無い: {sorted(missing)}")

    features = [
        {
            "type": "Feature",
            "properties": {"code": code6, "name": names[code6], "island": False},
            "geometry": {"type": "MultiPolygon", "coordinates": [[_simplify_ring(ring, SIMPLIFY_TOLERANCE_DEG) for ring in poly] for poly in grouped[code6]]},
        }
        for code6 in sorted(grouped)
    ]
    _verify_rings(features)
    encoded = json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out = OUT.parent / src_def["out"]
    out.write_bytes(encoded)
    print(f"ok  {len(features)} 自治体  {len(encoded) / 1024:.1f} KB  -> {out}")


def main() -> None:
    argparse.ArgumentParser(description='国土数値情報 N03 から行政区域の境界 GeoJSON を作る').parse_args()
    main_tokyo()
    for pref in OTHER_PREFECTURES:
        main_prefecture(pref)


if __name__ == "__main__":
    main()
