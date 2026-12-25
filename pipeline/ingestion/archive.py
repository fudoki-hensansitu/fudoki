from __future__ import annotations

import hashlib
import io
import json
import subprocess
import tarfile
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
    data = pack(files)
    sha256 = hashlib.sha256(data).hexdigest()
    upload(OBJECTS + sha256, data)
    upload(index_key(name), json.dumps({'sha256': sha256}).encode())


def get(name: str) -> dict[str, bytes] | None:
    index = download(index_key(name))
    if index is None:
        return None
    sha256 = json.loads(index)['sha256']
    data = download(OBJECTS + sha256)
    if data is None or hashlib.sha256(data).hexdigest() != sha256:
        raise ValueError(f'{index_key(name)} の中身が無いか、sha256 が違う')
    return unpack(data)


def pack(files: dict[str, bytes]) -> bytes:
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode='w') as tar:
        for name, data in sorted(files.items()):
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            tar.addfile(info, io.BytesIO(data))
    return stream.getvalue()


def unpack(data: bytes) -> dict[str, bytes]:
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        return {member.name: file.read() for member in tar if (file := tar.extractfile(member)) is not None}
