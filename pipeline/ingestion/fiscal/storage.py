from __future__ import annotations

import json
import os
import subprocess
import tempfile
from pathlib import Path, PurePosixPath

import gzip
import hashlib

from datetime import datetime, timedelta, timezone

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


def write_ocr(document: dict, item: dict, data: bytes, run: dict) -> Path:
    path = OBJECTS / safe_relative(ocr_key(document, item['id']))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(data, mtime=0))
    path.with_name(item['id'] + '.run.json').write_text(json.dumps(run, ensure_ascii=False, indent=1) + '\n')
    return path


def fetch_ocr(document: dict, item: dict, *, remote: bool = False) -> Path:
    if 'sha256' not in item:
        raise ValueError(f'OCR input is not pinned; run ingestion:ocr: {item["id"]}')
    path = OBJECTS / safe_relative(ocr_key(document, item['id']))
    if not path.exists():
        if not remote:
            raise FileNotFoundError(f'OCR observation is not cached: {item["id"]}')
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            try:
                r2.objects('get', ocr_key(document, item['id']), '--bucket-name', BUCKET, '--quiet', stdout=stream)
                verify_ocr(temporary, item)
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
    verify_ocr(path, item)
    return path


def save_ocr(document: dict, item: dict) -> None:
    path = fetch_ocr(document, item)
    if path.stat().st_size > 300_000_000:
        raise ValueError('cf REST upload limit exceeded; configure a file-based S3 multipart transport')
    r2.objects('put', ocr_key(document, item['id']), '--bucket-name', BUCKET, '--file', str(path), '--quiet',
               stdout=subprocess.DEVNULL)
    run = path.with_name(item['id'] + '.run.json')
    if run.exists():
        r2.objects('put', ocr_key(document, item['id'], '.run.json'), '--bucket-name', BUCKET, '--file', str(run),
                   '--quiet', stdout=subprocess.DEVNULL)


def safe_relative(value: str) -> str:
    path = PurePosixPath(value)
    if path.is_absolute() or '..' in path.parts or '\\' in value or not value or not path.parts or value != str(path) or any(ord(c) < 32 for c in value):
        raise ValueError(f'Unsafe input path: {value}')
    return str(path)


def object_path(reference: dict) -> Path:
    if reference.get('bucket', BUCKET) != BUCKET:
        raise ValueError('Only the private input bucket is supported')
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
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            r2.objects('get', reference['key'], '--bucket-name', reference.get('bucket', BUCKET), '--quiet',
                       stdout=stream)
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
    try:
        verify(temporary, reference)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    return path


CLEANUP_GRACE = timedelta(hours=24)


def original_files(document: dict, *, remote: bool = False) -> dict[str, str]:
    selection = manifest.selection_for(document)
    files = {}
    for conversion in document['conversions']:
        for item in manifest.resolved_inputs(document, conversion, selection):
            if item['sha256'] not in files:
                files[item['sha256']] = str(fetch(item, remote=remote))
    return files


def recent(item: dict, now: datetime) -> bool:
    modified = item.get('last_modified')
    return modified is not None and now - datetime.fromisoformat(modified.replace('Z', '+00:00')) < CLEANUP_GRACE


def cleanup(document: dict) -> int:
    manifest.validate(document)
    prefix = ocr_key(document, '', '')
    wanted = {ocr_key(document, item['id'], suffix) for _, item in manifest.ocr_inputs(document)
              for suffix in ('.json.gz', '.run.json')}
    removed = 0
    after = None
    now = datetime.now(timezone.utc)
    while True:
        if manifest.read(manifest.manifest_path(document['target'], document['direction'])) != document:
            raise ValueError('Saved manifest changed; cleanup stopped')
        command = ['cf', 'r2', 'objects', 'list', '--bucket-name', BUCKET, '--prefix', prefix, '--per-page', '1000']
        if after:
            command += ['--start-after', after]
        response = json.loads(subprocess.check_output(command))
        if not isinstance(response, list):
            raise ValueError('Unrecognized R2 listing response; no objects deleted')
        if not response:
            break
        keys = [item['key'] for item in response]
        if keys != sorted(set(keys)) or after is not None and keys[0] <= after:
            raise ValueError('Non-advancing R2 pagination; no page processed')
        for item in response:
            key = item['key']
            if not key.startswith(prefix):
                raise ValueError('R2 list returned an object outside the target/direction')
            name = key[len(prefix):]
            stored_ocr = '/' not in name and name.endswith(('.json.gz', '.run.json'))
            if key not in wanted and stored_ocr and not recent(item, now):
                if manifest.read(manifest.manifest_path(document['target'], document['direction'])) != document:
                    raise ValueError('Saved manifest changed; cleanup stopped')
                subprocess.run(['cf', 'r2', 'objects', 'delete', key, '--bucket-name', BUCKET, '--force', '--quiet'],
                               check=True, stdout=subprocess.DEVNULL)
                remaining = json.loads(subprocess.check_output(
                    ['cf', 'r2', 'objects', 'list', '--bucket-name', BUCKET, '--prefix', key, '--per-page', '1000']))
                if not isinstance(remaining, list):
                    raise ValueError('Unrecognized R2 listing response; deletion not confirmed')
                remaining_keys = [item['key'] for item in remaining]
                if remaining_keys != sorted(set(remaining_keys)) or any(not value.startswith(key) for value in remaining_keys):
                    raise ValueError('Invalid R2 listing response; deletion not confirmed')
                if key in remaining_keys:
                    raise ValueError(f'R2 object remains after delete: {key}')
                removed += 1
        after = keys[-1]
    return removed
