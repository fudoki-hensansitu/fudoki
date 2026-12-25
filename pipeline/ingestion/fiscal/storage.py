from __future__ import annotations

from collections.abc import Callable
import gzip
import hashlib
import json
import os
import subprocess
import tempfile
from pathlib import Path, PurePosixPath

from ingestion.fiscal import manifest
from ingestion.fiscal.manifest import BUCKET, ocr_key, sha_file
from ingestion import r2
from ingestion.paths import CACHE

OBJECTS = CACHE / 'objects'


def verify(path: Path, reference: dict) -> None:
    if ('bytes' in reference and path.stat().st_size != reference['bytes']) or sha_file(path) != reference['sha256']:
        raise ValueError('Stored object hash/size differs')


def verify_ocr(path: Path, reference: dict) -> bytes:
    data = gzip.decompress(path.read_bytes())
    if len(data) != reference['bytes'] or hashlib.sha256(data).hexdigest() != reference['sha256']:
        raise ValueError('OCR observation hash/size differs')
    return data


def ocr_path(sha256: str, suffix: str = '.json.gz') -> Path:
    return OBJECTS / ocr_key(sha256, suffix)


def write_ocr(data: bytes, run: dict) -> dict:
    pin = {'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}
    path = ocr_path(pin['sha256'])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(data, mtime=0))
    ocr_path(pin['sha256'], '.run.json').write_text(json.dumps(run, ensure_ascii=False, indent=1) + '\n')
    return pin


def read_ocr(pin: dict, *, remote: bool = False) -> bytes:
    path = ocr_path(pin['sha256'])
    if not path.exists():
        if not remote:
            raise FileNotFoundError(f'OCR observation is not cached; read it with --remote: {pin["sha256"]}')
        download(ocr_key(pin['sha256']), path, lambda temporary: verify_ocr(temporary, pin))
    return verify_ocr(path, pin)


def fetch_ocr(document: dict, item: dict, *, remote: bool = False) -> Path:
    if 'sha256' not in item:
        raise ValueError(f'OCR input is not pinned; run ingestion:ocr: {item["id"]}')
    read_ocr(item, remote=remote)
    return ocr_path(item['sha256'])


def save_ocr(pin: dict) -> None:
    read_ocr(pin)
    for suffix in ('.json.gz', '.run.json'):
        path = ocr_path(pin['sha256'], suffix)
        if path.exists():
            r2.objects('put', ocr_key(pin['sha256'], suffix), '--bucket-name', BUCKET, '--file', str(path), '--quiet',
                       stdout=subprocess.DEVNULL)


def download(key: str, path: Path, check: Callable[[Path], object]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            r2.objects('get', key, '--bucket-name', BUCKET, '--quiet', stdout=stream)
            stream.flush()
            check(temporary)
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def safe_relative(value: str) -> str:
    path = PurePosixPath(value)
    if path.is_absolute() or '..' in path.parts or '\\' in value or not value or not path.parts or value != str(path) or any(ord(c) < 32 for c in value):
        raise ValueError(f'Unsafe input path: {value}')
    return str(path)


def object_path(reference: dict) -> Path:
    return OBJECTS / safe_relative(reference['key'])


def fetch(reference: dict, *, remote: bool = False) -> Path:
    path = object_path(reference)
    if path.is_symlink() or not path.resolve().is_relative_to(OBJECTS.resolve()):
        raise ValueError('Object cache path escapes its root')
    if path.exists():
        try:
            verify(path, reference)
            return path
        except ValueError:
            if not remote:
                raise ValueError(f'Cached object differs from its reference (re-saved?); fetch with --remote: {reference["key"]}')
    elif not remote:
        raise FileNotFoundError(f'Object is not cached: {reference["key"]}')
    download(reference['key'], path, lambda temporary: verify(temporary, reference))
    return path


def original_files(document: dict, *, remote: bool = False) -> dict[str, str]:
    selection = manifest.selection_for(document)
    files = {}
    for conversion in document['conversions']:
        for item in manifest.resolved_inputs(document, conversion, selection):
            if item['sha256'] not in files:
                files[item['sha256']] = str(fetch(item, remote=remote))
    return files
