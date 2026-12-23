"""入れ済みの発言の議員のうち、議員の表に無い人を足す（手元で人が流す）。

    bun run --cwd pipeline minutes:members -- --local --jurisdiction 131105                  # ローカルの D1
    bun run --cwd pipeline minutes:members -- --database-id <id> --jurisdiction 131105       # 本番の会議録の D1（fudoki-assembly）
    bun run --cwd pipeline minutes:members -- --local --jurisdiction 131105 --dry-run        # 足す議員の名前と会議の数だけ出す

- 新しく取る会議の議員は minutes:ingest が発言と一緒に書く。これは、議員を書かなかった頃に入れた会議録の分を埋めるためのもの。
- 名前は発言の member_name のまま。宣言の `speakers.misprints`（出席者の欄の誤植）にある名前だけは、発言の member_name も正しい名前に直す。印字（speaker_label）は変えない。
- 何度流しても同じ結果になる。
- 書く前に --dry-run で名前を全部目で見る。議員の名前でないものがあれば、読み方を直して minutes:ingest の --reparse で入れ替える（議員も一緒に入る）。
"""
from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path

from ingestion.minutes.readers import CODES, reader
from serving.minutes_d1 import LOCAL_DATABASE_ID, check_tables, member_statement, misprint_statement, read_state, write
from serving.sync_d1 import D1, LOCAL_PERSIST_TO


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--database-id', help='会議録の D1（fudoki-assembly）の database id（本番）')
    target.add_argument('--local', action='store_true', help='ローカルの D1（miniflare）に書く')
    parser.add_argument('--persist-to', type=Path, default=LOCAL_PERSIST_TO, help='--local の状態の置き場')
    parser.add_argument('--jurisdiction', required=True, choices=CODES, help='自治体コード（131105 目黒区など）')
    parser.add_argument('--dry-run', action='store_true', help='書かずに、足す議員だけ出す')
    args = parser.parse_args()

    code = args.jurisdiction
    misprints = reader(code).speakers.misprints
    d1 = D1(LOCAL_DATABASE_ID if args.local else args.database_id, args.local, args.persist_to)
    check_tables(d1)
    state = read_state(d1, code, {})
    printed = Counter(name for _, name in state.unlisted)
    added = sorted({misprints.get(name, name) for name in printed} - state.members)
    print(f'議員の表にいる議員 {len(state.members)}、足す議員 {len(added)}', flush=True)
    for name in added:
        print(f'  + {name}  会議 {printed[name]}')
    fixes = [(name, misprints[name]) for name in printed if name in misprints]
    for name, right in fixes:
        print(f'  誤植 {name} → {right}  会議 {printed[name]}')
    if args.dry_run or not printed:
        return 0
    write(d1, [member_statement(code, name) for name in added] + [misprint_statement(code, *fix) for fix in fixes])
    left = read_state(d1, code, {}).unlisted
    print(f'書いた: 議員 {len(added)}、誤植の名前 {len(fixes)}、残り {len(left)} / cf {d1.calls} 回')
    return 1 if left else 0


if __name__ == '__main__':
    sys.exit(main())
