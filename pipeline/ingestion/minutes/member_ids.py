"""会議録の D1 の議員で member_id が空の行に、自治体コードとフルネームから UUIDv5 を書く（手元で人が流す）。

    bun run --cwd pipeline minutes:member-ids -- --local                  # ローカルの D1
    bun run --cwd pipeline minutes:member-ids -- --database-id <id>       # 本番の会議録の D1（fudoki-assembly）
    bun run --cwd pipeline minutes:member-ids -- --local --dry-run        # 書く行の数だけ出す

- apps/api/migrations-assembly/0002 が member_id の列を足した D1 に、それより前に入れた議員の ID を埋める。D1 の SQL では UUIDv5 を作れないので、migration では埋めない。
- ID の作り方は ingestion/minutes/common.py の member_id（minutes:ingest が新しい議員を書くときと同じ）。空の行が無ければ何も書かない。
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from serving.minutes_d1 import LOCAL_DATABASE_ID, check_tables, member_id_statements, write
from serving.sync_d1 import D1, LOCAL_PERSIST_TO


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--database-id', help='会議録の D1（fudoki-assembly）の database id（本番）')
    target.add_argument('--local', action='store_true', help='ローカルの D1（miniflare）に書く')
    parser.add_argument('--persist-to', type=Path, default=LOCAL_PERSIST_TO, help='--local の状態の置き場')
    parser.add_argument('--dry-run', action='store_true', help='書かずに、書く行の数だけ出す')
    args = parser.parse_args()

    d1 = D1(LOCAL_DATABASE_ID if args.local else args.database_id, args.local, args.persist_to)
    check_tables(d1)
    statements = member_id_statements(d1)
    print(f'member_id が空の議員 {len(statements)}', flush=True)
    if args.dry_run or not statements:
        return 0
    write(d1, statements)
    left = member_id_statements(d1)
    print(f'書いた: 議員 {len(statements)}、残り {len(left)} / cf {d1.calls} 回')
    return 1 if left else 0


if __name__ == '__main__':
    sys.exit(main())
