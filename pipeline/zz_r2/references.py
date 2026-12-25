from __future__ import annotations

import json
import re
import subprocess

from ingestion.paths import PIPELINE

ROOT = PIPELINE.parent


def git(*args: str) -> bytes:
    return subprocess.run(['git', *args], cwd=ROOT, check=True, capture_output=True).stdout


RECENT = '2026-12-04'


def refs() -> list[str]:
    """main、開いている PR（refs/open）、最近動いた branch。"""
    found = []
    for line in git('for-each-ref', '--format=%(committerdate:short) %(refname)', 'refs/remotes/origin', 'refs/open').decode().splitlines():
        day, name = line.split()
        if name.startswith('refs/open/') or name == 'refs/remotes/origin/main' or day >= RECENT:
            found.append(name)
    return found


def every_reference() -> dict:
    shas: set[str] = set()
    keys: set[str] = set()
    seen: set[str] = set()
    for ref in refs():
        for line in git('ls-tree', '-r', '--format=%(objectname) %(path)', ref, 'pipeline', 'packages', 'apps').decode().splitlines():
            blob, _, path = line.partition(' ')
            if not re.search(r'\.(json|jsonl|csv|py|ts|sql|ya?ml|md)$', path) or (blob, path) in seen:
                continue
            seen.add((blob, path))
    blobs = {blob for blob, _ in seen}
    bodies = {}
    process = subprocess.Popen(['git', 'cat-file', '--batch'], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    import threading
    threading.Thread(target=lambda: (process.stdin.write('\n'.join(sorted(blobs)).encode() + b'\n'), process.stdin.close())).start()
    for _ in blobs:
        name, kind, size = process.stdout.readline().decode().split()
        body = process.stdout.read(int(size))
        process.stdout.read(1)
        bodies[name] = body
    for body in bodies.values():
        shas.update(re.findall(r'(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])', body.decode(errors='replace')))
        keys.update(re.findall(r'(?:fiscal|inputs|project|population)/[A-Za-z0-9_./-]+', body.decode(errors='replace')))
    pattern = re.compile(r'^pipeline/ingestion/fiscal/jurisdictions/(\d{6}/\d{4}/[^/]+/(?:expenditure|revenue))\.json$')
    manifests = 0
    ocr: set[tuple[str, str]] = set()
    for blob, path in seen:
        if match := pattern.match(path):
            manifests += 1
            for conversion in json.loads(bodies[blob]).get('conversions', []):
                for item in conversion.get('ocr_inputs', []):
                    if 'sha256' in item:
                        ocr.add((f'fiscal/ingestion/{match[1]}/ocr/{item["id"]}.json.gz', item['sha256']))
                    for suffix in ('.json.gz', '.run.json'):
                        keys.add(f'fiscal/ingestion/{match[1]}/ocr/{item["id"]}{suffix}')
    return {'ocr': ocr, 'shas': shas, 'keys': keys, 'refs': len(refs()), 'blobs': len(blobs), 'manifests': manifests}
