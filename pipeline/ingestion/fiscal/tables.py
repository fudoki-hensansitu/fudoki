"""管理 JSON ごとの取り込みの表を、入力とコードから決まる key で R2 と手元に置く。

    python -m ingestion.fiscal.tables plan [--since <commit>]    # 表の無い管理 JSON を機械の数に分けて JSON で出す
    python -m ingestion.fiscal.tables convert [--put] <管理 JSON>...    # 変換して手元に置く（--put なら R2 にも）
"""
from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from functools import cache
import hashlib
import io
import json
import multiprocessing
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
import time

from ingestion import archive, r2
from ingestion.fiscal import manifest
from ingestion.lib import imports, poppler
from ingestion.paths import CACHE, PIPELINE

PREFIX = 'tables/'
SET = 'tables.tar'
SETS = CACHE / 'tables'
INDEX = 'tables.json'
MUPDF = PIPELINE / 'mupdf.version'
ASSEMBLY = PIPELINE / 'ingestion/fiscal/convert.py'
GATES = (Path(__file__).resolve(), ASSEMBLY)
WORKFLOWS = re.compile(r'^\.github/(workflows/(ingestion-tables|ingestion-store-check)\.yml|actions/)')
NOT_CONTENT = frozenset(PIPELINE / 'ingestion' / name for name in (
    'fiscal/manifest.py', 'fiscal/storage.py', 'fiscal/conservation.py', 'lib/imports.py', 'lib/digit_recheck.py'))
SCANNED = frozenset(f'fiscal/layouts/{name}/convert.py' for name in ('generic_scan', 'settlement_statement'))
MAX_SHARDS = 16
MANIFESTS_PER_SHARD = 8
MAX_JOBS = 4
WORKER_MEMORY = 1536 * 2 ** 20

BROKEN = (ValueError, OSError, tarfile.TarError)


class Missing(LookupError):
    pass


def shapes_tables(path: Path) -> bool:
    return path not in NOT_CONTENT and not manifest.is_check_module(path.name)


@cache
def assembly_files() -> frozenset[Path]:
    return frozenset(imports.closure([ASSEMBLY], follow=lambda importer, target: shapes_tables(target)))


@cache
def converter_files() -> frozenset[Path]:
    converters = manifest.INGESTION.glob('fiscal/**/layouts/**/convert.py')
    return assembly_files() | imports.closure(converters, follow=lambda importer, target: shapes_tables(target))


@cache
def environment() -> str:
    packages = imports.packages(converter_files())
    return imports.fingerprint(assembly_files(), f'python {poppler.pinned("python")}', f'poppler {poppler.pinned()}',
                               f'mupdf {MUPDF.read_text().strip()}', *packages)


def key(document: dict) -> str:
    from ingestion.lib.source_inconsistencies import declared_for

    material = {'environment': environment(), 'conversions': list(manifest.fingerprints(document).items()),
                'inconsistencies': {table['table_id']: declared for conversion in document['conversions']
                                    for table in conversion['expected_tables']
                                    if (declared := declared_for(document, table['table_id']))}}
    return hashlib.sha256(manifest.canonical(material)).hexdigest()[:32]


def name_of(document: dict, value: str) -> str:
    target = document['target']
    return (f'{target["jurisdiction"]}/{target["fiscal_year"]}/{manifest.document_slot(target)}/'
            f'{document["direction"]}-{value}')


def read_key(path: Path) -> str | None:
    try:
        document = manifest.read(path, check_code=False)
        return name_of(document, key(document))
    except Exception as error:
        print(f'::warning title=key を決められない::{relative(path)}: {type(error).__name__}: {error}', flush=True)
        return None


def relative(path: Path) -> str:
    return str(path.resolve().relative_to(PIPELINE))


def names(paths: list[Path]) -> dict[str, str | None]:
    with ProcessPoolExecutor(mp_context=multiprocessing.get_context('spawn')) as pool:
        return dict(zip(map(relative, paths), pool.map(read_key, paths, chunksize=16)))


def restore(document: dict, name: str, *, remote: bool = False) -> bool:
    destination = SETS / name
    if (destination / INDEX).is_file():
        check(document, destination)
        return True
    if not remote:
        return False
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix='.') as directory:
        stored = archive.get(PREFIX + name)
        if stored is None:
            return False
        with tarfile.open(fileobj=io.BytesIO(stored[SET])) as tar:
            tar.extractall(directory, filter='data')
        return place(document, Path(directory), destination)


def check(document: dict, directory: Path) -> None:
    from ingestion.fiscal.storage import verify

    try:
        tables = json.loads((directory / INDEX).read_text())
        manifest.validate_tables(document, tables)
        for table in tables:
            for reference in manifest.table_references(table).values():
                verify(directory / reference['object']['file'], reference['object'])
                if type(reference['row_count']) is not int:
                    raise ValueError('Saved table lacks its row count')
    except Exception as error:
        raise ValueError(f'Unusable table set: {type(error).__name__}: {str(error).partition(chr(10))[0]}') from error


def place(document: dict, source: Path, destination: Path) -> bool:
    check(document, source)
    try:
        source.rename(destination)
    except OSError:
        if not (destination / INDEX).is_file():
            raise
        check(document, destination)
    else:
        source.mkdir()
    return True


def restore_all(found: dict[str, str], *, remote: bool = False) -> set[str]:
    def usable(path: str, name: str) -> bool:
        try:
            return restore(json.loads((PIPELINE / path).read_text()), name, remote=remote)
        except BROKEN as error:
            print(f'::warning title=壊れた表の組::{archive.index_key(PREFIX + name)}: {type(error).__name__}: {error}（R2 から消せば変換し直す）', flush=True)
            return False

    with ThreadPoolExecutor(max_workers=16) as pool:
        return {name for name, restored in zip(found.values(), pool.map(usable, found, found.values())) if restored}


def content(name: str) -> str:
    return manifest.sha_file(SETS / name / INDEX)


def load(document: dict, *, remote: bool = False) -> tuple[list[dict], Path]:
    name = name_of(document, key(document))
    if not restore(document, name, remote=remote):
        raise Missing(f'変換した表が無い: {name}（手元では ingestion:convert で作る）')
    return json.loads((SETS / name / INDEX).read_text()), SETS / name


def keep(document: dict, converted: dict) -> str:
    name = name_of(document, key(document))
    candidate = json.loads(Path(converted['candidate']).read_text())
    tables = sorted(candidate.pop('tables'), key=lambda table: table['table_id'])
    manifest.validate_tables(document, tables)
    if candidate != document:
        raise ValueError('The manifest changed during conversion')
    destination = SETS / name
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix='.') as directory:
        for file, path in converted['files'].items():
            (Path(directory) / file).write_bytes(Path(path).read_bytes())
        (Path(directory) / INDEX).write_text(json.dumps(tables, ensure_ascii=False, sort_keys=True, indent=1) + '\n')
        place(document, Path(directory), destination)
    return name


def pack(directory: Path) -> bytes:
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode='w') as tar:
        for path in sorted(directory.iterdir()):
            info = tarfile.TarInfo(path.name)
            info.size = path.stat().st_size
            info.mode = 0o644
            with path.open('rb') as file:
                tar.addfile(info, file)
    return stream.getvalue()


def put(name: str) -> None:
    archive.put(PREFIX + name, {SET: pack(SETS / name)})


def convert_one(path: Path, upload: bool) -> str | None:
    from ingestion.fiscal.convert import convert
    from ingestion.fiscal.storage import original_files

    try:
        document = manifest.read(path)
        with tempfile.TemporaryDirectory(prefix='ingestion-') as directory:
            converted = convert(path, original_files(document, remote=True), Path(directory) / 'candidate', remote=True,
                                persist_answers=False, ask_answers=False)
            name = keep(document, converted)
        if upload:
            put(name)
        return None
    except Exception as error:
        return f'{type(error).__name__}: {error}'


def convert_group(paths: list[Path], upload: bool) -> list[tuple[Path, str | None, float]]:
    found = []
    for path in paths:
        started = time.monotonic()
        reason = convert_one(path, upload)
        found.append((path, reason, time.monotonic() - started))
    return found


def convert_all(paths: list[Path], *, upload: bool) -> dict:
    failed = {}
    with ProcessPoolExecutor(max_workers=jobs(), mp_context=multiprocessing.get_context('spawn')) as pool:
        for finished in pool.map(convert_group, groups(paths), [upload] * len(paths)):
            for path, reason, seconds in finished:
                print(f'{relative(path)}: {reason or "変換した"}（{seconds:.0f}秒）', flush=True)
                if reason is not None:
                    failed[relative(path)] = reason
                    escaped = reason.replace('%', '%25').replace('\n', '%0A')
                    print(f'::warning title=変換できない::{relative(path)}: {escaped}', flush=True)
    return {'converted': len(paths) - len(failed), 'failed': failed}


def jobs() -> int:
    cpus = len(os.sched_getaffinity(0)) if hasattr(os, 'sched_getaffinity') else os.cpu_count() or 1
    memory = os.sysconf('SC_PAGE_SIZE') * os.sysconf('SC_PHYS_PAGES')
    return max(1, min(MAX_JOBS, cpus, memory // WORKER_MEMORY))


def groups(paths: list[Path]) -> list[list[Path]]:
    owner: dict[str, list[Path]] = {}
    found: list[list[Path]] = []
    for path in paths:
        group = [path]
        shas = {item['sha256'] for conversion in json.loads(path.read_text())['conversions']
                if conversion['converter'] not in SCANNED for item in conversion['inputs']}
        for other in {id(owner[sha]): owner[sha] for sha in shas if sha in owner}.values():
            group = other + group
            found.remove(other)
        found.append(group)
        for sha in [*shas, *(sha for sha, value in owner.items() if any(item in group for item in value))]:
            owner[sha] = group
    return found


def shards(paths: list[Path]) -> list[list[Path]]:
    def size(group: list[Path]) -> int:
        return sum(path.stat().st_size for path in group)

    grouped = sorted(groups(paths), key=lambda group: (-size(group), str(group[0])))
    count = min(MAX_SHARDS, len(grouped), -(-len(paths) // MANIFESTS_PER_SHARD))
    found: list[list[Path]] = [[] for _ in range(count)]
    for group in grouped:
        min(found, key=size).extend(group)
    return found


def gate_changes(changed: list[str]) -> list[str]:
    gates = {str(path.relative_to(PIPELINE.parent)) for path in imports.closure(GATES) - converter_files()}
    return [path for path in changed if path in gates or WORKFLOWS.match(path)]


def plan(since: str | None) -> dict:
    from ingestion.generic import observations

    found = names(manifest.paths())
    stored = r2.listing(archive.INDEX + PREFIX, manifest.BUCKET)
    missing = [PIPELINE / path for path, name in found.items() if name is not None and archive.index_key(PREFIX + name) not in stored]
    changed = [] if since is None else subprocess.run(
        ['git', 'diff', '--name-only', since, 'HEAD'], cwd=PIPELINE.parent, check=True, capture_output=True, text=True).stdout.splitlines()
    return {'missing': len(missing), 'shards': [[relative(path) for path in shard] for shard in shards(missing)],
            'observation': observations.code(), 'gate_changes': gate_changes(changed)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    planned = sub.add_parser('plan')
    planned.add_argument('--since', help='この commit からの差分に、検査のコードの変更があるかも調べる')
    converted = sub.add_parser('convert')
    converted.add_argument('paths', nargs='+')
    converted.add_argument('--put', action='store_true')
    args = parser.parse_args()
    if args.command == 'plan':
        print(json.dumps(plan(args.since), ensure_ascii=False))
        return
    poppler.require()
    print(json.dumps(convert_all([PIPELINE / path for path in args.paths], upload=args.put), ensure_ascii=False))


if __name__ == '__main__':
    main()
