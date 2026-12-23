"""会議録の D1 の会議の ID（自治体コードとサイトの番号）を、会議の中身から作る UUIDv5 に書き換える（手元で人が1回流す）。

    bun run --cwd pipeline minutes:reid -- --database-id <id> --dry-run   # 書き換える会議と発言の数だけ出す
    bun run --cwd pipeline minutes:reid -- --database-id <id>
    bun run --cwd pipeline minutes:reid -- --local

- 新しい ID は common.py の meeting_id。VOICES は D1 の題、ほかは今の ID の後ろの部分を材料にする。
- 台帳の VOICES の行も、番号を題に替える（本番のときだけ）。D1 の会議が台帳に無いか、2つの会議で同じ ID になれば、何も書かずに止まる。
- 会議の行は発言の後に書き換える。途中で止まっても流し直せば続きから書く。
- 手元の写し（.cache/assembly/<自治体コード>/raw/）も、VOICES の番号の名前を題の名前に替える。同じ会議の写しが2つあれば新しい方を残す。
"""
from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path

from ingestion.minutes import ledger
from ingestion.minutes.common import meeting_id
from ingestion.minutes.ingest import CACHE
from ingestion.minutes.readers import CODES, reader
from ingestion.minutes.voices import Voices, local_id_of, page_title
from serving.minutes_d1 import LOCAL_DATABASE_ID, MEETING, SPEECH, check_tables
from serving.sync_d1 import D1, LOCAL_PERSIST_TO, literal

MEETINGS_PER_BATCH = 50


def titled(rows: dict[str, ledger.Row], titles: dict[str, str]) -> dict[str, ledger.Row]:
    return {i: ledger.Row(i, row.url, row.sha) for old, row in rows.items() for i in [titles.get(old, old)]}


def new_ids(meetings: list[tuple[str, str, str]], ledgers: dict[str, dict[str, ledger.Row]]) -> tuple[dict[str, str], dict[str, dict[str, ledger.Row]]]:
    ids: dict[str, str] = {}
    renamed: dict[str, dict[str, ledger.Row]] = {}
    for code, rows in ledgers.items():
        olds = {old.removeprefix(f'{code}:'): title for old, c, title in meetings if c == code and old.startswith(f'{code}:')}
        voices = isinstance(reader(code), Voices)
        local_ids = {old: local_id_of(title) if voices else old for old, title in olds.items()}
        renamed[code] = titled(rows, local_ids)
        if unknown := sorted(old for old, new in local_ids.items() if new not in renamed[code]):
            raise SystemExit(f'{code}: 台帳に無い会議が {len(unknown)} ある: {", ".join(unknown[:20])}')
        if len(renamed[code]) != len(rows):
            raise SystemExit(f'{code}: 2つの会議が同じ ID になる')
        stored = {i for i, c, _ in meetings if c == code}
        targets = {f'{code}:{old}': meeting_id(code, new) for old, new in local_ids.items()}
        if len(set(targets.values()) - stored) != len(targets):
            raise SystemExit(f'{code}: 2つの会議が同じ ID になる')
        ids |= targets
    return ids, renamed


def rename_cache(directory: Path) -> int:
    files = sorted((f for f in directory.glob('*.html') if f.stem.isdecimal()), key=lambda f: f.stat().st_mtime)
    for file in files:
        title = page_title(file.read_text(encoding='utf-8'))
        if not title:
            continue
        target = directory / f'{local_id_of(title)}.html'
        if target.exists() and target.stat().st_mtime > file.stat().st_mtime:
            file.unlink()
        else:
            file.replace(target)
    return len(files)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--database-id', help='会議録の D1（fudoki-assembly）の database id（本番）')
    target.add_argument('--local', action='store_true', help='ローカルの D1（miniflare）に書く')
    parser.add_argument('--persist-to', type=Path, default=LOCAL_PERSIST_TO, help='--local の状態の置き場')
    parser.add_argument('--dry-run', action='store_true', help='書かずに、書き換える会議と発言の数だけ出す')
    args = parser.parse_args()

    d1 = D1(LOCAL_DATABASE_ID if args.local else args.database_id, args.local, args.persist_to)
    check_tables(d1)
    results = d1.batch([{'sql': f'select "meeting_id", "jurisdiction_code", "title" from "{MEETING}"'},
                        {'sql': f'select count(*) from "{SPEECH}" where "meeting_id" like \'______:%\''}])
    meetings = [tuple(r) for r in results[0]['results']['rows']]
    ledgers = {code: ledger.read(code) for code in CODES}
    ids, renamed = new_ids(meetings, ledgers)
    codes = {old: code for old, code, _ in meetings}
    counts = Counter(codes[old] for old in ids)
    print(f'書き換える会議 {len(ids)} / {len(meetings)}、発言 {results[1]["results"]["rows"][0][0]}', flush=True)
    for code, n in sorted(counts.items()):
        print(f'  {code}  {n} 会議')
    if args.dry_run:
        return 0
    if not args.local:
        for code, rows in renamed.items():
            if rows != ledgers[code]:
                ledger.write(code, rows)
                print(f'台帳 minutes/{code}.jsonl の {len(rows)} 会議を題の名前に替えた。PR にして残す')
    pairs = sorted(ids.items())
    for i in range(0, len(pairs), MEETINGS_PER_BATCH):
        d1.batch([{'sql': f'update "{table}" set "meeting_id" = {literal(new)} where "meeting_id" = {literal(old)}'}
                  for old, new in pairs[i:i + MEETINGS_PER_BATCH] for table in (SPEECH, MEETING)])
    files = sum(rename_cache(CACHE / code / 'raw') for code in CODES if isinstance(reader(code), Voices))
    print(f'書き換えた: 会議 {len(pairs)}、手元の写しの名前 {files} / cf {d1.calls} 回')
    return 0


if __name__ == '__main__':
    sys.exit(main())
