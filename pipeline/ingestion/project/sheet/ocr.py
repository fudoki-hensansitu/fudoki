"""文字の層の無い（スキャン）・字形の壊れた評価の冊を OCR で読む。

宣言の `ocr` に依頼（`request`、既定は全頁を Paddle で読み VLM に聞かない）を書くと、その冊は `page_words` の代わりに
OCR の観測の行（Paddle の検出の箱）を語として読む。観測は一度だけ取り、内容の SHA を宣言の `observations` に固定し、
財政の表の OCR と同じく非公開 R2 に置く。

    python -m ingestion.project.sheet.ocr 131059          # 未固定の冊を読み、手元に置いて宣言に固定する
    python -m ingestion.project.sheet.ocr 131059 --save   # 固定した観測を R2 に置く
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from ingestion.fiscal.storage import OBJECTS, read_ocr, save_ocr, write_ocr

REQUEST = {'engine': 'paddle', 'vlm_fallback': False, 'allow_blank': True}


def acquire(path: Path, request: dict) -> tuple[bytes, dict]:
    from ingestion.generic import page_words
    from ingestion.lib import scan_ocr

    request = {**REQUEST, **request}
    if 'pages' not in request:
        request['pages'] = list(range(1, page_words.page_count(path) + 1))
    return scan_ocr.acquire(path, request)


def main() -> None:
    from ingestion.project import run

    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('jurisdiction')
    parser.add_argument('--save', action='store_true', help='固定した観測を R2 に置く')
    args = parser.parse_args()
    declaration = run.declaration(args.jurisdiction)
    declared = json.loads(declaration.read_text(encoding='utf-8')) if declaration.exists() else []
    entries = [{'jurisdiction': args.jurisdiction, **e} for e in declared if 'ocr' in e]
    if not entries:
        raise SystemExit(f'{args.jurisdiction}: 宣言に ocr が無い')
    for entry in entries:
        observations = entry['ocr'].setdefault('observations', {})
        for origin in run.sheet_sources([entry]):
            sha = origin['sha256']
            if args.save:
                if sha not in observations:
                    raise SystemExit(f'{origin["fiscal_year"]} {sha[:12]}: 観測が宣言に固定されていない（先に --save なしで読む）')
                save_ocr(observations[sha])
                print(f'{origin["fiscal_year"]} {sha[:12]}: R2 に置いた', file=sys.stderr)
                continue
            if sha in observations:
                read_ocr(observations[sha], remote=True)
                continue
            data, record = acquire(run.fetch(origin['reference'], remote=True), entry['ocr'].get('request', {}))
            observations[sha] = pin = write_ocr(data, record)
            print(f'{origin["fiscal_year"]} {sha[:12]}: {len(json.loads(data)["pages"])} 頁を読んだ', file=sys.stderr)
            pin_declaration(declaration, entry, sha, pin)


def pin_declaration(path: Path, entry: dict, sha: str, pin: dict) -> None:
    import fcntl

    with open(OBJECTS.parent / 'project-ocr.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        declared = json.loads(path.read_text(encoding='utf-8'))
        target = next(e for e in declared if e.get('years') == entry.get('years') and 'ocr' in e)
        target['ocr'].setdefault('observations', {})[sha] = pin
        temporary = path.with_name(f'.{path.name}.tmp')
        temporary.write_text(json.dumps(declared, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        os.replace(temporary, path)


if __name__ == '__main__':
    main()
