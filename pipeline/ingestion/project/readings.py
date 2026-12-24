"""事業評価の読んだ結果と頁の文字を、自治体ごとに出典と読み方から決まる key で R2 に置く。

    python -m ingestion.project.readings    # 手元で読み終えた自治体のうち、R2 に無いものを置く
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile

from ingestion import archive, r2
from ingestion.fiscal.manifest import BUCKET
from ingestion.project import run

PREFIX = 'fiscal/project-readings/'


def files(sources: list[dict]) -> list[Path]:
    return sorted({path for source in sources for path in (run.reading_cache(source), run.page_text_cache(source))})


def key(jurisdiction: str, sources: list[dict]) -> str:
    names = '\n'.join(path.name for path in files(sources))
    return f'{PREFIX}{jurisdiction}-{hashlib.sha256(names.encode()).hexdigest()[:32]}.tar'


def by_jurisdiction(sources: list[dict]) -> dict[str, list[dict]]:
    found: dict[str, list[dict]] = {}
    for source in sources:
        if not ('ocr' in source and source['ocr'] is None):
            found.setdefault(source['jurisdiction'], []).append(source)
    return found


def restore(sources: list[dict]) -> None:
    for jurisdiction, declared in by_jurisdiction(sources).items():
        wanted = {path.name: path for path in files(declared)}
        if all(run.reading_cache(source).is_file() for source in declared):
            continue
        run.CACHE.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=run.CACHE) as directory:
            if not archive.extract(key(jurisdiction, declared), Path(directory)):
                continue
            for path in Path(directory).iterdir():
                if path.name in wanted:
                    wanted[path.name].parent.mkdir(parents=True, exist_ok=True)
                    os.replace(path, wanted[path.name])


def save() -> list[str]:
    stored = r2.listing(PREFIX, BUCKET)
    saved = []
    for jurisdiction, declared in by_jurisdiction(run.sheet_sources(run.origins()['sheets'])).items():
        name = key(jurisdiction, declared)
        if name in stored or not all(run.reading_cache(source).is_file() for source in declared):
            continue
        archive.put(name, {path.name: path for path in files(declared) if path.is_file()})
        saved.append(jurisdiction)
    return saved


if __name__ == '__main__':
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    print(json.dumps({'saved': save()}))
