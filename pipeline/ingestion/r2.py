from __future__ import annotations

import datetime
import hashlib
import hmac
import http.client
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import IO

WAITS = (15, 30, 45, 60, 60, 60, 60, 60)


def objects(*args: str, stdout: IO[bytes] | int | None = None, quiet: bool = False) -> subprocess.CompletedProcess:
    command = ['cf', 'r2', 'objects', *args]
    if args[0] in ('get', 'put') and (keys := s3_keys()):
        body = Path(args[args.index('--file') + 1]).read_bytes() if args[0] == 'put' else None
        return s3_object(command, keys, args[1], args[args.index('--bucket-name') + 1], body, stdout, quiet)
    for wait in (*WAITS, None):
        done = subprocess.run(command, stdout=subprocess.PIPE if stdout is None else stdout, stderr=subprocess.PIPE)
        if done.returncode == 0:
            return done
        if wait is None or b'429 Too Many Requests' not in done.stderr:
            if not quiet:
                print(done.stderr.decode(errors='replace'), end='', file=sys.stderr, flush=True)
            raise subprocess.CalledProcessError(done.returncode, command, done.stdout, done.stderr)
        print(f'cf r2 rate limited; retrying in {wait}s: {" ".join(args[:2])}', file=sys.stderr, flush=True)
        time.sleep(wait)
        if stdout is not None and not isinstance(stdout, int):
            stdout.seek(0)
            stdout.truncate()
    raise AssertionError('unreachable')


def listing(prefix: str, bucket: str) -> set[str]:
    found: list[str] = []
    while True:
        after = ('--start-after', found[-1]) if found else ()
        page = json.loads(objects('list', '--bucket-name', bucket, '--prefix', prefix, '--per-page', '1000', *after).stdout)
        if not isinstance(page, list):
            raise ValueError('Unrecognized R2 listing response')
        if not page:
            return set(found)
        keys = [item['key'] for item in page]
        if keys != sorted(set(keys)) or found and keys[0] <= found[-1]:
            raise ValueError('Non-advancing R2 pagination')
        found += keys


_KEYS: list[tuple[str, str] | None] = []


def s3_keys() -> tuple[str, str] | None:
    if not _KEYS:
        _KEYS.append(derive_keys())
    return _KEYS[0]


def derive_keys() -> tuple[str, str] | None:
    token, account = os.environ.get('CLOUDFLARE_API_TOKEN'), os.environ.get('CLOUDFLARE_ACCOUNT_ID')
    if not token or not account:
        return None
    for path in (f'accounts/{account}/tokens/verify', 'user/tokens/verify'):
        request = urllib.request.Request(f'https://api.cloudflare.com/client/v4/{path}',
                                         headers={'Authorization': f'Bearer {token}'})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                token_id = json.load(response).get('result', {}).get('id')
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError, TimeoutError, ValueError):
            continue
        if token_id:
            return token_id, hashlib.sha256(token.encode()).hexdigest()
    print('R2 S3 credentials not found; using cf', file=sys.stderr, flush=True)
    return None


def s3_object(command: list[str], keys: tuple[str, str], key: str, bucket: str, upload: bytes | None,
              stdout: IO[bytes] | int | None, quiet: bool) -> subprocess.CompletedProcess:
    method = 'GET' if upload is None else 'PUT'
    account = os.environ['CLOUDFLARE_ACCOUNT_ID']
    host = f'{account}.r2.cloudflarestorage.com'
    path = '/' + urllib.parse.quote(f'{bucket}/{key}', safe='/-_.~')
    for wait in (*WAITS, None):
        request = urllib.request.Request(f'https://{host}{path}', data=upload, method=method,
                                         headers=signed_headers(method, host, path, keys))
        status, body = None, bytearray()
        try:
            with urllib.request.urlopen(request, timeout=300) as response:
                length = response.headers.get('Content-Length')
                received = 0
                while chunk := response.read(1 << 20):
                    received += len(chunk)
                    if stdout is None:
                        body += chunk
                    elif not isinstance(stdout, int):
                        stdout.write(chunk)
                if length is not None and received != int(length):
                    raise http.client.IncompleteRead(b'', int(length) - received)
            if stdout is None:
                return subprocess.CompletedProcess(command, 0, bytes(body), b'')
            if not isinstance(stdout, int):
                stdout.flush()
            return subprocess.CompletedProcess(command, 0, None, b'')
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError, TimeoutError) as error:
            status = getattr(error, 'code', None)
            if status == 404:
                stderr = f'The specified object does not exist: {bucket}/{key}\n'.encode()
            else:
                stderr = f'R2 S3 {method} failed ({status or error!r}): {bucket}/{key}\n'.encode()
            if wait is None or (status is not None and status != 429 and status < 500):
                if not quiet:
                    print(stderr.decode(), end='', file=sys.stderr, flush=True)
                raise subprocess.CalledProcessError(1, command, None, stderr) from error
            print(f'R2 S3 {method} failed ({status or error!r}); retrying in {wait}s: {key}', file=sys.stderr, flush=True)
            time.sleep(wait)
            if stdout is not None and not isinstance(stdout, int):
                stdout.seek(0)
                stdout.truncate()
    raise AssertionError('unreachable')


def signed_headers(method: str, host: str, path: str, keys: tuple[str, str]) -> dict[str, str]:
    now = datetime.datetime.now(datetime.timezone.utc)
    stamp, day = now.strftime('%Y%m%dT%H%M%SZ'), now.strftime('%Y%m%d')
    payload = 'UNSIGNED-PAYLOAD'
    signed = 'host;x-amz-content-sha256;x-amz-date'
    canonical = f'{method}\n{path}\n\nhost:{host}\nx-amz-content-sha256:{payload}\nx-amz-date:{stamp}\n\n{signed}\n{payload}'
    scope = f'{day}/auto/s3/aws4_request'
    to_sign = f'AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{hashlib.sha256(canonical.encode()).hexdigest()}'
    key = ('AWS4' + keys[1]).encode()
    for part in (day, 'auto', 's3', 'aws4_request'):
        key = hmac.new(key, part.encode(), hashlib.sha256).digest()
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    return {
        'x-amz-date': stamp,
        'x-amz-content-sha256': payload,
        'Authorization': f'AWS4-HMAC-SHA256 Credential={keys[0]}/{scope}, '
                         f'SignedHeaders={signed}, Signature={signature}',
    }
