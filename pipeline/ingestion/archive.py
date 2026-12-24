from __future__ import annotations

import io
import subprocess
import tarfile
import tempfile
from pathlib import Path

from ingestion import r2
from ingestion.fiscal.manifest import BUCKET

LIMIT = 300_000_000


def pack(files: dict[str, Path]) -> bytes:
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode='w') as tar:
        for name, path in sorted(files.items()):
            data = path.read_bytes()
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            tar.addfile(info, io.BytesIO(data))
    return stream.getvalue()


def put(key: str, files: dict[str, Path]) -> None:
    data = pack(files)
    if len(data) > LIMIT:
        raise ValueError(f'{key} is {len(data)} bytes, over the REST upload limit')
    with tempfile.NamedTemporaryFile() as stream:
        stream.write(data)
        stream.flush()
        r2.objects('put', key, '--bucket-name', BUCKET, '--file', stream.name, '--quiet', stdout=subprocess.DEVNULL)


def extract(key: str, directory: Path) -> bool:
    try:
        data = r2.objects('get', key, '--bucket-name', BUCKET, '--quiet', quiet=True).stdout
    except subprocess.CalledProcessError as error:
        reason = error.stderr.replace(key.encode(), b'')
        if b'10007' in reason or b'does not exist' in reason:
            return False
        raise
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        tar.extractall(directory, filter='data')
    return True
