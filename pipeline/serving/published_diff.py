"""build した marts と、公開中の中身（前回の同期の写し）の差を Markdown にする。D1 は読まない。

    uv run python -m serving.published_diff --snapshot <file> --output <md> [--warehouse <file> ...] [--jurisdiction 131202 ...] [--priority-jurisdiction 131202 ...]

ふだんは `publish --report <md>` から呼び、PR の check が PR のコメントに出す。
行の ID は名前から作るので、名前が変わると ID も変わる。ID が消えた行と増えた行が、同じ出典の同じ位置に1つずつあれば、同じ行の変更として並べる。
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Sequence

import duckdb

from ingestion.lib.name_warnings_checks import suffix_warnings, unseen_names
from ingestion.paths import CACHE
from serving import contract, sync_d1
from serving.sync_d1 import SNAPSHOT_CATALOG, WAREHOUSE, literal

TABLES_DIR = CACHE / 'tables'
DIRECTION_LABELS = {'expenditure': '歳出', 'revenue': '歳入'}

MEMORY_LIMIT = '6GB'
DOCUMENTS = 30
EXAMPLES = 20
CELL = 120
KINDS = ('金額', '名前', 'その他', '増える', '消える')
DOCUMENT_KINDS = {'settlement': '決算', 'initial': '当初予算'}
HEADING_DROPPED = frozenset({'計', '合計', '歳出合計', '歳入合計', '特定財源の内訳', '特定財源の説明'})
NOTE = '<sub>比べた相手は、main の最後に成功した同期の写し</sub>'
FIELDS = ('direction', 'line', 'id', 'jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name', 'code', 'name',
          'amount_yen', 'department')
PLACE = ('origin_id', 'source_page', 'source_x0', 'source_y0', 'source_line')


def lines(prefix: str, scope: str) -> str:
    parts = []
    for direction, label in (('expenditure', '歳出'), ('revenue', '歳入')):
        for line, key in (('subject', '科目'), ('detail', '内訳')):
            department = 's.department' if (direction, line) == ('expenditure', 'detail') else 'null'
            parts.append(
                f"select '{label}' as direction, '{key}' as line, s.{line}_id as id, d.jurisdiction_code, d.fiscal_year, "
                f'd.document_kind, d.account_name, s.code, s.name, s.amount_yen, {department}::varchar as department, '
                f'{", ".join(f"l.{c}" for c in PLACE)} '
                f'from {prefix}{direction}_{line} s join {prefix}{direction} d using ({direction}_id) '
                f'left join {prefix}{direction}_location l on l.line_id = s.{line}_id')
    for line, column in (('シートの予算額', 'budget_yen'), ('シートの決算額', 'settled_yen')):
        parts.append(f"select '事業評価' as direction, '{line}' as line, sheet_id || '-{column}' as id, jurisdiction_code, fiscal_year, "
                     f'null as document_kind, account_name, null as code, name, {column} as amount_yen, department, '
                     'origin_id, page as source_page, null as source_x0, null as source_y0, null as source_line '
                     f'from {prefix}evaluation_sheet')
    return f'select * from ({" union all ".join(parts)}) {scope}'


def compare(con: duckdb.DuckDBPyConnection, scope: str) -> None:
    fields = ', '.join(FIELDS)
    for side, prefix in (('after', 'main.'), ('before', f'{SNAPSHOT_CATALOG}.main.')):
        con.execute(f'create or replace temp table {side}_lines as {lines(prefix, scope)}')
    con.execute(f'create or replace temp table before_names as '
                f'select distinct name from ({lines(f"{SNAPSHOT_CATALOG}.main.", "")}) where name is not null')
    con.execute(f'create or replace temp table touched as select id from (select {fields} from after_lines except '
                f'select {fields} from before_lines) union select id from (select {fields} from before_lines except '
                f'select {fields} from after_lines)')
    place = ', '.join(('direction', 'line', *PLACE))
    for side, other in (('after', 'before'), ('before', 'after')):
        con.execute(f'create or replace temp table {side}_only as select *, count(*) over (partition by {place}) as shared '
                    f'from {side}_lines where id in (select id from touched) and id not in (select id from {other}_lines) '
                    f'and ({" or ".join(f"{c} is not null" for c in PLACE)})')
    same_place = ' and '.join(f'a.{c} is not distinct from b.{c}' for c in ('direction', 'line', *PLACE))
    con.execute('create or replace temp table pairs as '
                'select id as after_id, id as before_id from touched '
                'where id in (select id from after_lines) and id in (select id from before_lines) '
                f'union all select a.id, b.id from after_only a join before_only b on {same_place} where a.shared = 1 and b.shared = 1')
    columns = ', '.join(f'coalesce(a.{c}, b.{c}) as {c}' for c in FIELDS if c not in ('id', 'name', 'amount_yen', 'code', 'department'))
    con.execute(f"""create or replace temp table changes as
        with joined as (
            select after_id, before_id from pairs
            union all select id, null from touched where id in (select id from after_lines) and id not in (select after_id from pairs)
            union all select null, id from touched where id in (select id from before_lines) and id not in (select before_id from pairs))
        select {columns}, b.name as before_name, a.name as after_name, b.amount_yen as before_amount, a.amount_yen as after_amount,
            case when b.id is null then '増える' when a.id is null then '消える'
                 when a.amount_yen is distinct from b.amount_yen then '金額'
                 when a.name is distinct from b.name then '名前' else 'その他' end as kind
        from joined left join after_lines a on a.id = after_id left join before_lines b on b.id = before_id""")


def totals(con: duckdb.DuckDBPyConnection, scope: str) -> None:
    parts = []
    for direction, label in (('expenditure', '歳出'), ('revenue', '歳入')):
        key = f'{direction}_id'
        parts.append(f"select '{label}' as direction, * from (select coalesce(a.jurisdiction_code, b.jurisdiction_code) as jurisdiction_code, "
                     'coalesce(a.fiscal_year, b.fiscal_year) as fiscal_year, coalesce(a.document_kind, b.document_kind) as document_kind, '
                     'coalesce(a.account_name, b.account_name) as account_name, b.total_yen as before_total, a.total_yen as after_total '
                     f'from main.{direction} a full join {SNAPSHOT_CATALOG}.main.{direction} b on a.{key} = b.{key} '
                     f'where a.total_yen is distinct from b.total_yen or a.{key} is null or b.{key} is null)')
    con.execute(f'create or replace temp table totals as select * from ({" union all ".join(parts)}) {scope}')


def table_counts(con: duckdb.DuckDBPyConnection, tables: dict[str, sync_d1.Table], jurisdictions: Sequence[str]
                 ) -> tuple[list[tuple[str, int, int]], list[str]]:
    published: dict[str, set[str]] = {}
    for name, column in con.execute('select table_name, column_name from duckdb_columns() where database_name = ?', [SNAPSHOT_CATALOG]).fetchall():
        published.setdefault(name, set()).add(column)
    counts: list[tuple[str, int, int]] = []
    reshaped = [name for name in sync_d1.ordered(tables) if published.get(name) != {c['name'] for c in tables[name]['columns']}]
    for name in [name for name in sync_d1.ordered(tables) if name not in reshaped]:
        try:
            diff = sync_d1.snapshot_diff(con, name, tables[name], jurisdictions or None)
        except (duckdb.BinderException, duckdb.CatalogException):
            if not reshaped:
                raise
            reshaped.append(name)
            continue
        if diff.changes:
            counts.append((name, len(diff.deletes), len(diff.writes)))
    return counts, reshaped


def cell(value: object) -> str:
    text = re.sub(r'\s+', ' ', '' if value is None else str(value))
    text = text if len(text) <= CELL else text[:CELL] + '…'
    return re.sub(r'([\\|`*_<>\[\]#~])', r'\\\1', text).replace('@', '@\u200b')


def yen(value: int | None) -> str:
    return '印字なし' if value is None else f'{value:,}円'


def table(head: Sequence[str], rows: Sequence[Sequence[str]]) -> list[str]:
    return ['| ' + ' | '.join(head) + ' |', '|' + ' --- |' * len(head), *('| ' + ' | '.join(row) + ' |' for row in rows)]


def document(year: int, kind: str | None, direction: str, account: str | None) -> str:
    return ' '.join(cell(part) for part in (f'{year}年度', DOCUMENT_KINDS.get(kind or '', kind), direction, account) if part)


def _dicts(cursor) -> list[dict]:
    names = [item[0] for item in cursor.description]
    return [dict(zip(names, item)) for item in cursor.fetchall()]


def dropped_chars(jurisdictions: Sequence[str], changed: set[tuple]) -> tuple[list[dict], int]:
    codes = list(jurisdictions) or [path.name for path in TABLES_DIR.iterdir() if path.is_dir()] if TABLES_DIR.is_dir() else []
    found = []
    total = 0
    for code in codes:
        for path in sorted(TABLES_DIR.glob(f'{code}/*/*/*/*.text-conservation.json')):
            try:
                result = json.loads(path.read_text())
            except (OSError, ValueError):
                continue
            if 'error' in result or not result.get('dropped_examples'):
                continue
            parts = path.relative_to(TABLES_DIR).parts
            raw_direction = parts[3].rsplit('-', 1)[0]
            direction = DIRECTION_LABELS.get(raw_direction, raw_direction)
            table_id = path.name.removesuffix('.text-conservation.json')
            kind, account = _dropped_document(code, parts[1], parts[2], raw_direction, table_id, path.parent)
            if (code, int(parts[1]), kind, direction, account) not in changed:
                continue
            examples = [item for item in result['dropped_examples'] if item.get('text', '') not in HEADING_DROPPED]
            total += result.get('totals', {}).get('dropped', 0) - sum(
                len(item.get('text', '')) for item in result['dropped_examples'] if item.get('text', '') in HEADING_DROPPED)
            for item in examples:
                found.append({'jurisdiction_code': code, 'fiscal_year': int(parts[1]),
                              'document_kind': kind, 'direction': direction, 'account_name': account,
                              'table_id': table_id, 'page': item.get('page'), 'text': item.get('text', '')})
    return sorted(found, key=lambda item: (item['jurisdiction_code'], item['fiscal_year'],
                                           item['document_kind'] or '', item['direction'],
                                           item['account_name'] or '', item['table_id'],
                                           item['page'] or 0, item['text'])), total


def _dropped_document(code: str, year: str, slot: str, direction: str, table_id: str,
                      directory: Path) -> tuple[str | None, str | None]:
    manifest_path = (CACHE.parent / 'ingestion' / 'fiscal' / 'jurisdictions' / code / year / slot
                     / f'{direction}.json')
    kind = slot if slot in DOCUMENT_KINDS else None
    try:
        kind = json.loads(manifest_path.read_text())['target']['document_kind']
    except (OSError, ValueError, KeyError):
        pass
    account = None
    try:
        tables = json.loads((directory / 'tables.json').read_text())
        account = next((item.get('account') for item in tables if item.get('table_id') == table_id), None)
    except (OSError, ValueError):
        pass
    return kind, account


def name_warnings(con: duckdb.DuckDBPyConnection, jurisdictions: Sequence[str],
                    priority: Sequence[str] = ()) -> dict[str, list[dict] | int]:
    subject = _dicts(con.execute(
        'select a.jurisdiction_code, a.fiscal_year, a.document_kind, a.direction, a.account_name, a.line, '
        's.level, a.name, a.source_page, a.source_line from after_lines a '
        'join main.expenditure_subject s on s.subject_id = a.id '
        "where a.direction = '歳出' and a.line = '科目'"))
    suffix = suffix_warnings(subject)
    after = _dicts(con.execute(
        'select jurisdiction_code, fiscal_year, document_kind, direction, account_name, line, name, '
        "source_page, source_line from after_lines where line in ('科目', '内訳')"))
    before = {item[0] for item in con.execute('select name from before_names').fetchall()}
    unseen = unseen_names(after, before)
    changed = {tuple(row) for row in con.execute(
        'select jurisdiction_code, fiscal_year, document_kind, direction, account_name from changes '
        'union select jurisdiction_code, fiscal_year, document_kind, direction, account_name from totals').fetchall()}
    dropped, dropped_total = dropped_chars(jurisdictions, changed)
    first = set(priority)
    order = lambda items: sorted(items, key=lambda item: item.get('jurisdiction_code') not in first)
    return {'suffix': order(suffix), 'unseen': order(unseen), 'dropped': order(dropped), 'dropped_total': dropped_total}


def warnings_section(warnings: dict[str, list[dict] | int], names: dict[str, str]) -> list[str]:
    dropped_total = warnings.get('dropped_total', len(warnings['dropped']))
    out = ['### 怪しい行（名前の警告）', '',
           '・'.join([f'末尾の警告 **{len(warnings["suffix"]):,}** 行',
                       f'ほかで見ない名前 **{len(warnings["unseen"]):,}** 行',
                       f'印字から落ちた文字 **{dropped_total:,}** 文字']),
           'LLM はこの行の印字だけを見ればよい。', '']
    for key, title, unit, columns, to_row in (
            ('suffix', '末尾の警告', '行', ('自治体', '資料', '頁', '行', '名前'), lambda item: (
                cell(names.get(item['jurisdiction_code'], item['jurisdiction_code'])),
                document(item['fiscal_year'], item['document_kind'], item['direction'], item['account_name']),
                f"{item['source_page']}頁" if item.get('source_page') is not None else '—',
                item['line'] + (f" {item['source_line']}行目" if item.get('source_line') is not None else ''),
                cell(item['name']))),
            ('unseen', 'ほかで見ない名前', '行', ('自治体', '資料', '頁', '行', '名前'), lambda item: (
                cell(names.get(item['jurisdiction_code'], item['jurisdiction_code'])),
                document(item['fiscal_year'], item['document_kind'], item['direction'], item['account_name']),
                f"{item['source_page']}頁" if item.get('source_page') is not None else '—',
                item['line'] + (f" {item['source_line']}行目" if item.get('source_line') is not None else ''),
                cell(item['name']))),
            ('dropped', '印字から落ちた文字', '文字', ('自治体', '資料', '表', '頁', '落ちた文字'), lambda item: (
                cell(names.get(item['jurisdiction_code'], item['jurisdiction_code'])),
                document(item['fiscal_year'], item['document_kind'], item['direction'], item['account_name']),
                cell(item['table_id']),
                f"{item['page']}頁" if item.get('page') is not None else '—',
                cell(item['text'])))):
        items = warnings[key]
        if not items:
            continue
        shown = items[:EXAMPLES]
        if key == 'dropped':
            note = f'、例 {EXAMPLES} 件' if len(items) > EXAMPLES else ''
            label = f'{title}（{dropped_total:,} {unit}{note}）'
        else:
            label = f'{title}（{len(items):,} {unit}' + (f'のうち {EXAMPLES} {unit}' if len(items) > EXAMPLES else '') + '）'
        out += ['<details><summary>' + label + '</summary>', '']
        out += table(columns, [to_row(item) for item in shown])
        out += ['', '</details>', '']
    if not any(warnings.values()):
        out += ['怪しい行は無い。', '']
    return out


def diff_section(con: duckdb.DuckDBPyConnection, counts: list[tuple[str, int, int]],
                 names: dict[str, str]) -> list[str]:
    out = []
    kinds = dict(con.execute('select kind, count(*) from changes group by 1').fetchall())
    changed_totals = con.execute('select count(*) from totals').fetchone()[0]
    out += ['・'.join([f'合計額が変わる資料 **{changed_totals:,}**', *(f'{k} **{kinds.get(k, 0):,}** 行' for k in KINDS)]), '']
    documents = con.execute(f"""
        with lines as (select jurisdiction_code, fiscal_year, document_kind, direction, account_name,
                {', '.join(f"count(*) filter (where kind = '{k}') as k{i}" for i, k in enumerate(KINDS))}
            from changes group by all),
        joined as (select coalesce(l.jurisdiction_code, t.jurisdiction_code) as jurisdiction_code, coalesce(l.fiscal_year, t.fiscal_year) as fiscal_year,
                coalesce(l.document_kind, t.document_kind) as document_kind, coalesce(l.direction, t.direction) as direction,
                coalesce(l.account_name, t.account_name) as account_name, t.jurisdiction_code is not null as total_changed,
                before_total, after_total, {', '.join(f'coalesce(k{i}, 0) as k{i}' for i in range(len(KINDS)))}
            from lines l full join totals t on {' and '.join(f'l.{c} is not distinct from t.{c}' for c in ('jurisdiction_code', 'fiscal_year', 'document_kind', 'direction', 'account_name'))})
        select * from joined order by total_changed desc, k0 desc, {' + '.join(f'k{i}' for i in range(1, len(KINDS)))} desc, jurisdiction_code, fiscal_year, document_kind, direction, account_name
        """).fetchall()
    if documents:
        out += table(('自治体', '資料', '合計額', *KINDS), [
            (cell(names.get(code, code)), document(year, kind, direction, account),
             f'{yen(before)} → {yen(after)}' if changed else '同じ', *(f'{n:,}' if n else '' for n in numbers))
            for code, year, kind, direction, account, changed, before, after, *numbers in documents[:DOCUMENTS]])
        out += [''] + ([f'ほか {len(documents) - DOCUMENTS:,} 資料', ''] if len(documents) > DOCUMENTS else [])
    for kind in KINDS:
        if not (total := kinds.get(kind, 0)) or kind == 'その他':
            continue
        rows = con.execute('select jurisdiction_code, fiscal_year, document_kind, direction, account_name, line, before_name, after_name, '
                           'before_amount, after_amount from changes where kind = ? '
                           'order by abs(coalesce(after_amount, 0) - coalesce(before_amount, 0)) desc, jurisdiction_code, fiscal_year, direction, line, before_name, after_name limit ?', [kind, EXAMPLES]).fetchall()
        out += ['<details><summary>' + f'{kind}（{total:,} 行{f"のうち {EXAMPLES} 行" if total > EXAMPLES else ""}）' + '</summary>', '']
        out += table(('自治体', '資料', '行', '名前', '金額'), [
            (cell(names.get(code, code)), document(year, doc, direction, account), line,
             cell(after if before is None or before == after else before if after is None else f'{before} → {after}'),
             yen(old if new is None and kind == '消える' else new) if old == new or kind in ('増える', '消える') else f'{yen(old)} → {yen(new)}')
            for code, year, doc, direction, account, line, before, after, old, new in rows])
        out += ['', '</details>', '']
    if counts:
        out += ['<details><summary>D1 に書く行（表ごと）</summary>', '',
                *table(('表', '消す', '書く'), [(f'`{name}`', f'{deletes:,}', f'{writes:,}') for name, deletes, writes in counts]), '', '</details>', '']
    return out


def render(con: duckdb.DuckDBPyConnection, counts: list[tuple[str, int, int]], reshaped: list[str],
           jurisdictions: Sequence[str] = (), priority: Sequence[str] = ()) -> str:
    out = ['### 公開中の数字との差', '']
    if reshaped:
        out += [f'写しと列が違う表: {", ".join(f"`{name}`" for name in reshaped)}（この表の行数は比べていない）', '']
    warnings = name_warnings(con, jurisdictions, priority)
    names = dict(con.execute('select jurisdiction_code, name from main.jurisdiction').fetchall())
    if not counts and not reshaped:
        if not any(warnings.values()):
            return '\n'.join([*out, '差は無い。', '', NOTE, ''])
        out += ['差は無い。', '']
    else:
        out += diff_section(con, counts, names)
    out += warnings_section(warnings, names)
    return '\n'.join([*out, NOTE, ''])


def report(warehouses: Sequence[Path], snapshot: Path, jurisdictions: Sequence[str] = (),
           priority: Sequence[str] = ()) -> str:
    if not snapshot.is_file():
        return '### 公開中の数字との差\n\n公開中の写し（前回の同期が残す cache）が無く、比べられなかった。main の同期が1回通った後に流し直す。\n'
    con = duckdb.connect(config={'memory_limit': MEMORY_LIMIT, 'temp_directory': str(WAREHOUSE.parent / 'duckdb-tmp')})
    try:
        if len(warehouses) == 1:
            sync_d1.attach_warehouses(con, warehouses, 'w')
            con.execute('use w')
        else:
            sync_d1.attach_warehouses(con, warehouses, 'memory')
        con.execute(f'attach {literal(str(snapshot))} as {SNAPSHOT_CATALOG} (read_only)')
        scope = f'where jurisdiction_code in ({", ".join(literal(j) for j in jurisdictions)})' if jurisdictions else ''
        counts, reshaped = table_counts(con, contract.load(), jurisdictions)
        try:
            compare(con, scope)
            totals(con, scope)
        except (duckdb.BinderException, duckdb.CatalogException):
            if not reshaped:
                raise
            return f'### 公開中の数字との差\n\n写しと列が違う表があり、行を比べられなかった: {", ".join(f"`{name}`" for name in reshaped)}\n'
        return render(con, counts, reshaped, jurisdictions, priority)
    finally:
        con.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--warehouse', type=Path, action='append', help='build した warehouse（複数指定可）')
    parser.add_argument('--snapshot', type=Path, required=True, help='前回の同期の写し')
    parser.add_argument('--output', type=Path, required=True, help='Markdown の書き出し先')
    parser.add_argument('--jurisdiction', action='append', default=[], metavar='CODE', help='その自治体の行だけを比べる（複数指定可）')
    parser.add_argument('--priority-jurisdiction', action='append', default=[], metavar='CODE',
                        help='怪しい行の一覧でこの自治体を先に出す（複数可）')
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(report(args.warehouse or [WAREHOUSE], args.snapshot, args.jurisdiction, args.priority_jurisdiction), encoding='utf-8')
    print(args.output.read_text(encoding='utf-8'))


if __name__ == '__main__':
    main()
