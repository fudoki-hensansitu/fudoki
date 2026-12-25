from __future__ import annotations

import datetime
import hashlib
import hmac
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from html import unescape

from ingestion.fiscal.manifest import BUCKET
from ingestion.r2 import s3_keys


def request(method: str, key: str = '', query: dict[str, str] | None = None, body: bytes | None = None,
            headers: dict[str, str] | None = None) -> tuple[bytes, dict[str, str]]:
    keys = s3_keys()
    assert keys is not None, 'R2 の鍵が無い'
    host = f'{os.environ["CLOUDFLARE_ACCOUNT_ID"]}.r2.cloudflarestorage.com'
    path = '/' + urllib.parse.quote(f'{BUCKET}/{key}' if key else BUCKET, safe='/-_.~')
    search = '&'.join(f'{urllib.parse.quote(k, safe="-_.~")}={urllib.parse.quote(v, safe="-_.~")}' for k, v in sorted((query or {}).items()))
    for wait in (2, 5, 15, 30, 60, 60, 120, None):
        now = datetime.datetime.now(datetime.timezone.utc)
        stamp, day = now.strftime('%Y%m%dT%H%M%SZ'), now.strftime('%Y%m%d')
        payload = hashlib.sha256(body or b'').hexdigest()
        signed = 'host;x-amz-content-sha256;x-amz-date'
        canonical = f'{method}\n{path}\n{search}\nhost:{host}\nx-amz-content-sha256:{payload}\nx-amz-date:{stamp}\n\n{signed}\n{payload}'
        scope = f'{day}/auto/s3/aws4_request'
        text = f'AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{hashlib.sha256(canonical.encode()).hexdigest()}'
        secret = ('AWS4' + keys[1]).encode()
        for part in (day, 'auto', 's3', 'aws4_request'):
            secret = hmac.new(secret, part.encode(), hashlib.sha256).digest()
        signature = hmac.new(secret, text.encode(), hashlib.sha256).hexdigest()
        call = urllib.request.Request(f'https://{host}{path}' + (f'?{search}' if search else ''), data=body, method=method, headers={
            **(headers or {}), 'x-amz-date': stamp, 'x-amz-content-sha256': payload,
            'Authorization': f'AWS4-HMAC-SHA256 Credential={keys[0]}/{scope}, SignedHeaders={signed}, Signature={signature}'})
        try:
            with urllib.request.urlopen(call, timeout=300) as response:
                data = response.read()
                length = response.headers.get('Content-Length')
                if method == 'GET' and length is not None and int(length) != len(data):
                    raise ConnectionError('short read')
                return data, dict(response.headers)
        except urllib.error.HTTPError as error:
            if wait is None or error.code < 500 and error.code != 429:
                raise RuntimeError(f'{method} {key}: {error.code} {error.read()[:300]!r}') from None
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            if wait is None:
                raise
        time.sleep(wait)
    raise AssertionError


def listing() -> list[dict]:
    found, token = [], None
    while True:
        query = {'list-type': '2', 'max-keys': '1000', **({'continuation-token': token} if token else {})}
        text = request('GET', query=query)[0].decode()
        for item in re.findall(r'<Contents>(.*?)</Contents>', text, re.S):
            field = lambda name: unescape(re.search(f'<{name}>(.*?)</{name}>', item, re.S)[1])
            found.append({'key': field('Key'), 'etag': field('ETag').strip('"'), 'size': int(field('Size')),
                          'modified': field('LastModified')})
        if '<IsTruncated>true' not in text:
            break
        token = unescape(re.search('<NextContinuationToken>(.*?)</NextContinuationToken>', text)[1])
    assert len({item['key'] for item in found}) == len(found)
    return found
