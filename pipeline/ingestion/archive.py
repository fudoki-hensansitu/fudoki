from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

from ingestion import r2
from ingestion.fiscal.manifest import BUCKET

OBJECTS = 'derived/objects/'
INDEX = 'derived/index/'


def upload(key: str, data: bytes) -> None:
    with tempfile.NamedTemporaryFile() as stream:
        stream.write(data)
        stream.flush()
        r2.objects('put', key, '--bucket-name', BUCKET, '--file', stream.name, '--quiet', stdout=subprocess.DEVNULL)


def download(key: str) -> bytes | None:
    try:
        return r2.objects('get', key, '--bucket-name', BUCKET, '--quiet', quiet=True).stdout
    except subprocess.CalledProcessError as error:
        reason = error.stderr.replace(key.encode(), b'')
        if b'10007' in reason or b'does not exist' in reason:
            return None
        raise


def index_key(name: str) -> str:
    return f'{INDEX}{name}.json'


def put(name: str, files: dict[str, bytes]) -> None:
    index = {file: hashlib.sha256(data).hexdigest() for file, data in files.items()}
    contents = {index[file]: data for file, data in files.items()}
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda sha: upload(OBJECTS + sha, contents[sha]), contents))
    upload(index_key(name), json.dumps(index, ensure_ascii=False, sort_keys=True).encode())


def get(name: str) -> dict[str, bytes] | None:
    listed = download(index_key(name))
    if listed is None:
        return None
    index = json.loads(listed)
    with ThreadPoolExecutor(max_workers=8) as pool:
        files = dict(zip(index, pool.map(lambda sha: download(OBJECTS + sha), index.values())))
    for file, data in files.items():
        if data is None or hashlib.sha256(data).hexdigest() != index[file]:
            raise ValueError(f'{index_key(name)} の {file} の中身が無いか、sha256 が違う')
    return files
