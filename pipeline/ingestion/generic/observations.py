from __future__ import annotations

from collections.abc import Callable
from functools import cache
import hashlib
import json
import os
from pathlib import Path

from ingestion.lib import imports, poppler
from ingestion.paths import CACHE

HERE = Path(__file__).resolve().parent
READERS = (HERE / 'observe.py', HERE / 'scan_rules.py', *(
    HERE / 'patterns/quirks' / f'{name}.py' for name in
    ('vector_rules', 'page_edge_rules', 'dotted_column_rules', 'skewed_cell_rows', 'gapped_column_rules')))


@cache
def code() -> str:
    files = imports.closure(READERS, follow=lambda importer, target: target.name != 'catalog.json')
    return imports.fingerprint(files, f'poppler {poppler.pinned()}')[:8]


def words(source: dict, pages: list[int]) -> Path:
    return _file(source['sha256'], ','.join(map(str, pages)))


def remembered(sha: str, settings: dict, make: Callable[[], object]) -> object:
    path = _file(sha, json.dumps(settings, ensure_ascii=False, sort_keys=True))
    if path.exists():
        return json.loads(path.read_text())
    found = make()
    save(path, found)
    return found


def save(path: Path, found: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(f'.{path.name}.{os.getpid()}')
    partial.write_text(json.dumps(found, ensure_ascii=False))
    partial.replace(path)


def _file(sha: str, asked: str) -> Path:
    return CACHE / 'generic-observation' / f'{sha}-{hashlib.sha256(asked.encode()).hexdigest()[:16]}-{code()}.json'
