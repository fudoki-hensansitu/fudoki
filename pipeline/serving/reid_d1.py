"""D1 の ID（64桁の16進）を、dbt と同じ UUIDv5 に書き換える（手元で人が1回流す）。

    bun run --cwd pipeline serving:reid -- --database-id <id> [--dry-run]
    bun run --cwd pipeline serving:reid -- --local [--persist-to <dir>] [--dry-run]
    bun run --cwd pipeline serving:reid -- --database-id <id> --serving off   # 書き換えの前に API を止める（後で on）

- dbt は ID を uuid5(NAMESPACE, 今までの sha256 の16進) で作る（pipeline/shared/ids.py、dbt/macros/content_id.sql）。
  D1 の SQL には SHA-1 が無いので migration では書けない。表を主キーの順に読み、手元で新しい値を計算して update で書く。
- 材料に別の ID を含む ID（project_year_id と link_id）は、書き換えた後の ID から dbt と同じ式で作る。
- 64桁の16進でない値は書き換えない。途中で止まっても流し直せば続きから書く。
- 書き終えたら sync_state の印を消す。次の同期は D1 を読んで warehouse と比べる。
- 書き換えの間は新旧の ID が混ざるので、control の serving が on のときは書かずに止まる。API を止めているので、cf の呼び出しの間を空けず、1頁の書き込みを4本並べて流す。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable, Iterator

from serving.sync_d1 import D1, LOCAL_DATABASE_ID, LOCAL_PERSIST_TO, MAX_STATEMENT_BYTES, invalidate, literal, pack
from shared.ids import content_id, uuid_of

HEX = re.compile(r'[0-9a-f]{64}')
READ_ROWS = 4000
WRITERS = 4

Row = dict[str, object]


def material(*names: str) -> Callable[[Row], str]:
    return lambda row: content_id(json.dumps([str(row[n]) for n in names], ensure_ascii=False, separators=(',', ':')))


def project_year_id(row: Row) -> str:
    return content_id(json.dumps(['project_year', row['project_id'], str(row['fiscal_year'])], separators=(',', ':')))


TABLES: dict[str, tuple[str, list[str], dict[str, Callable[[Row], str]]]] = {
    'expenditure': ('expenditure_id', ['expenditure_id'], {}),
    'expenditure_subject': ('subject_id', ['subject_id', 'node_key', 'parent_subject_id', 'expenditure_id'], {}),
    'expenditure_detail': ('detail_id', ['detail_id', 'node_key', 'parent_detail_id', 'subject_id', 'expenditure_id'], {}),
    'expenditure_location': ('line_id', ['line_id'], {}),
    'expenditure_origin_link': ('link_id', ['expenditure_id'], {'link_id': material('expenditure_id', 'origin_id')}),
    'revenue': ('revenue_id', ['revenue_id'], {}),
    'revenue_subject': ('subject_id', ['subject_id', 'node_key', 'parent_subject_id', 'revenue_id'], {}),
    'revenue_detail': ('detail_id', ['detail_id', 'node_key', 'parent_detail_id', 'subject_id', 'revenue_id'], {}),
    'revenue_location': ('line_id', ['line_id'], {}),
    'revenue_origin_link': ('link_id', ['revenue_id'], {'link_id': material('revenue_id', 'origin_id')}),
    'evaluation': ('evaluation_id', ['evaluation_id'], {}),
    'evaluation_origin': ('origin_id', ['evaluation_id'], {}),
    'evaluation_sheet': ('sheet_id', ['sheet_id', 'evaluation_id', 'initial_expenditure_subject_id',
                                      'settlement_expenditure_subject_id'], {}),
    'evaluation_indicator': ('indicator_id', ['indicator_id', 'sheet_id'], {}),
    'evaluation_indicator_value': ('value_id', ['value_id', 'indicator_id'], {}),
    'evaluation_sheet_project': ('link_id', ['sheet_id', 'project_id'], {'link_id': material('sheet_id', 'project_id')}),
    'project': ('project_id', ['project_id', 'parent_project_id'], {}),
    'project_year': ('project_year_id', ['project_id', 'initial_expenditure_detail_id', 'settlement_expenditure_detail_id'],
                     {'project_year_id': project_year_id}),
    'source_page_text': ('page_id', ['page_id'], {}),
}


def columns(table: str) -> list[str]:
    key, mapped, derived = TABLES[table]
    extra = {'expenditure_origin_link': ['origin_id'], 'revenue_origin_link': ['origin_id'],
             'project_year': ['fiscal_year']}.get(table, [])
    return list(dict.fromkeys([key, *mapped, *derived, *extra]))


def renamed(table: str, row: Row) -> Row:
    _, mapped, derived = TABLES[table]
    new = dict(row)
    for name in mapped:
        value = row[name]
        if isinstance(value, str) and HEX.fullmatch(value):
            new[name] = uuid_of(value)
    for name, make in derived.items():
        if isinstance(row[name], str) and HEX.fullmatch(row[name]):
            new[name] = make(new)
    return new


def update_statements(table: str, rows: list[Row]) -> Iterator[str]:
    key, mapped, derived = TABLES[table]
    pairs = [(old, new) for old, new in ((r, renamed(table, r)) for r in rows) if old != new]
    names = [n for n in [*mapped, *derived] if any(old[n] != new[n] for old, new in pairs)]
    if not pairs:
        return
    head = f'update "{table}" set ' + ', '.join(f'"{n}" = m.column{i + 2}' for i, n in enumerate(names)) + ' from (values '
    tail = f') as m where "{table}"."{key}" = m.column1'
    chunk: list[str] = []
    size = len(head) + len(tail)
    for old, new in pairs:
        value = '(' + ', '.join([literal(old[key]), *(literal(new[n]) for n in names)]) + ')'
        if chunk and size + len(value) + 2 > MAX_STATEMENT_BYTES:
            yield head + ', '.join(chunk) + tail
            chunk, size = [], len(head) + len(tail)
        chunk.append(value)
        size += len(value) + 2
    yield head + ', '.join(chunk) + tail


def pages(d1: D1, table: str) -> Iterator[list[Row]]:
    key, mapped, derived = TABLES[table]
    cols = columns(table)
    old = f'length("{key}") = 64' if key in mapped or key in derived else '1 = 1'
    last = ''
    while True:
        sql = (f'select {", ".join(chr(34) + c + chr(34) for c in cols)} from "{table}" '
               f'where {old} and "{key}" > {literal(last)} order by "{key}" limit {READ_ROWS}')
        rows = [dict(zip(cols, r)) for r in d1.batch([{'sql': sql}])[0]['results']['rows']]
        if not rows:
            return
        yield rows
        last = str(rows[-1][key])


def serving(d1: D1) -> str | None:
    rows = d1.batch([{'sql': "select value from control where key = 'serving'"}])[0]['results']['rows']
    return rows[0][0] if rows else None


def reid(d1: D1, dry_run: bool, log: Callable[[str], None] = lambda m: print(m, flush=True)) -> int:
    if not dry_run and serving(d1) == 'on':
        raise SystemExit("API が提供中（control の serving が on）。書き換えの間は新旧の ID が混ざるので、"
                         "serving を off にしてから流す")
    total = 0
    with ThreadPoolExecutor(WRITERS) as pool:
        for table in TABLES:
            count = 0
            for rows in pages(d1, table):
                count += sum(renamed(table, r) != r for r in rows)
                if not dry_run:
                    for future in [pool.submit(d1.batch, b) for b in pack(update_statements(table, rows))]:
                        future.result()
            log(f'{table}: {count} 行')
            total += count
    if not dry_run:
        invalidate(d1)
    return total


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--database-id', help='fudoki-api の D1 の database id（本番）')
    target.add_argument('--local', action='store_true', help='ローカルの D1（miniflare）に書く')
    parser.add_argument('--persist-to', type=Path, default=LOCAL_PERSIST_TO, help='--local の状態の置き場')
    parser.add_argument('--dry-run', action='store_true', help='書かずに、書き換える行の数だけ出す')
    parser.add_argument('--serving', choices=['on', 'off'], help='書き換えずに、API の提供（control の serving）を切り替えるだけにする')
    args = parser.parse_args()
    d1 = D1(LOCAL_DATABASE_ID if args.local else args.database_id, args.local, args.persist_to, pause=0)
    if args.serving:
        d1.batch([{'sql': f"update control set value = {literal(args.serving)} where key = 'serving'"}])
        print(f'serving: {serving(d1)}')
        return 0
    total = reid(d1, args.dry_run)
    print(f'{"書き換える" if args.dry_run else "書き換えた"}行 {total} / cf {d1.calls} 回')
    return 0


if __name__ == '__main__':
    sys.exit(main())
