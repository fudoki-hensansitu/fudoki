"""議会の会議録を発言単位に切って、D1 に差分で書く（手元で人が流す。CI・Actions では回さない）。

    bun run --cwd pipeline minutes:ingest -- --local --jurisdiction 131024             # ローカルの D1 に、まだ無い会議を足す
    bun run --cwd pipeline minutes:ingest -- --database-id <id> --jurisdiction 131024  # 本番の会議録の D1（fudoki-assembly）に、まだ無い会議を足す
    bun run --cwd pipeline minutes:ingest -- --local --jurisdiction 131024 --dry-run   # 差分と、台帳と D1 の食い違いだけ出す（会議の一覧は取りに行くが、会議録の取得と書き込みはしない）
    bun run --cwd pipeline minutes:ingest -- --local --jurisdiction 131024 --refetch r08_yosan20260319   # 入れ済みの会議を取り直し、変わっていれば入れ替える
    bun run --cwd pipeline minutes:ingest -- --local --jurisdiction 131024 --reparse --dry-run   # 入れ済みの会議を手元の写しから読み直し、話し手の役職と名前（議員も）と印字・本文の差だけ出す（--dry-run を外すと書く）

- 取る議会と見始める年は `source_selection/<自治体コード>.json` の `minutes_selection`（selected のときだけ流せる、`since` の年から今年まで）。
- 入れる先の D1 にまだ無い会議だけを議会のサイトから取り、その分だけ書く。差分が無ければ一覧を見るだけで書き込みは0。
- 会議の ID は、自治体コードと台帳の local_id から決まる UUIDv5（common.py の meeting_id）。local_id は、日付と会議体の入るサイトの番号（中央区の r08_yosan20260305 など）。
  VOICES の番号は日付順の通し番号で、会議が後から載るとずれるので、local_id には会議録の題を使い、番号は取りに行く URL にだけ使う。
- サイトの URL が D1 と変わった会議は、source_url と台帳の url だけを書き直す。
- 取り直した会議録の開催日が D1 と違えば、別の会議かもしれないので何も書かずに止まる。
- 本番の D1 に書いた会議は、会議録の URL（kensakusystem のセッションの Code= は外す）と content_hash を台帳 `source_selection/minutes/<自治体コード>.jsonl` に足す・書き換える。台帳の変更は PR にして残す。--reparse は台帳を触らない。
- 取った HTML は `pipeline/.cache/assembly/<自治体コード>/raw/` に置き、取り直すとき以外はサイトへ行かない。
- 表は D1 にだけ置き、dbt・marts・serving/sync_d1.py を通さない（議会の表は sync_d1.py の対象外なので、同期は触らない）。
  表は予算・決算の D1（fudoki-api）と分けた会議録の D1（fudoki-assembly）に置く。表と列は dbt の `models/d1/_sources.yml` が宣言し、`apps/api/migrations-assembly` が作る。D1 を読み書きするのは `serving/minutes_d1.py` で、表を作らず、D1 の列が yml と違えば書く前に止まる。
- 推定でしか決まらない項目（問いと答えの対応・款）は持たない。議員のフルネームは印字・名簿・出席者の欄で1人に決まるときだけ入れる。
- 議員の表に無い名前が出たら、名前を出して何も書かずに止まる。議員の名前だと目で見てから `--add-members` を付けて流し直す（選挙・補選のあとと、新しく足す自治体）。
- 発言の話し手が1人の議員に決まれば、その議員も ID（自治体コードとフルネームの UUIDv5、common.py の member_id）と一緒に、発言より先に書く。入れ済みの発言の議員が議員の表に揃っていなければ、何も書かずに止まる。埋めるのは `minutes:members`。
- 区側の話し手の役職と名前は、議会ごとに宣言した印字のルール（`jurisdictions/<自治体コード>.json` の `speakers`、分け方は `speakers.py`）で分ける。宣言したどのルールにも当たらない印字と、議員・進行なのに役職も番号も無い印字があれば、何も書かずに止まる。
- 同じ D1 に同時に2本流さない（差分は流し始めの D1 の中身から決めるので、並ぶと同じ会議を二重に書く）。
- 会議録のシステムは自治体ごとに違うので、読み方はシステムごとの module に置く（中央区は `chuo.py`、kensakusystem.jp は `kensaku.py`、VOICES は `voices.py`、島しょの村の PDF は `islands.py`）。
  どの読み方で読むかと、話し手のルール・VOICES の印の意味は議会ごとに `jurisdictions/<自治体コード>.json` に宣言する（`readers.py` が読み込むときに検査する）。
"""
from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path

from ingestion.minutes import ledger
from ingestion.minutes.common import Meeting, Speech, State, Unreadable, meeting_id, reiwa
from ingestion.minutes.readers import CODES, reader
from ingestion.minutes.speakers import assign
from serving.minutes_d1 import (LOCAL_DATABASE_ID, check_tables, meeting_statements, member_statement, read_speakers,
                                read_state, speaker_statement, url_statement, write)
from serving.sync_d1 import D1, LOCAL_PERSIST_TO

PIPELINE = Path(__file__).resolve().parents[2]
CACHE = PIPELINE / '.cache/assembly'

Parsed = tuple[str, Meeting, list[Speech], bool]


def fetch(source, local_id: str, force: bool) -> str:
    file = CACHE / source.code / 'raw' / f'{local_id}.html'
    if not force and file.exists():
        return file.read_text(encoding='utf-8')
    page = source.download(local_id)
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(page, encoding='utf-8')
    return file.read_text(encoding='utf-8')


def parse_all(source, pages: list[tuple[str, str, bool]], members: set[str]) -> tuple[list[Parsed], list[str]]:
    parsed: list[Parsed] = []
    skipped: list[str] = []
    for local_id, page, replace in pages:
        try:
            meeting, speeches = source.parse(local_id, page, members)
        except Unreadable as error:
            skipped.append(local_id)
            print(f'  飛ばす: {error}', flush=True)
            continue
        for s in speeches:
            if s.member_name:
                s.member_name = source.speakers.misprints.get(s.member_name, s.member_name)
        parsed.append((local_id, meeting, speeches, replace))
    return parsed, skipped


def new_members(state: State, known: set[str], written: list[Parsed]) -> list[str]:
    return sorted(known.union(s.member_name for _, _, speeches, _ in written for s in speeches if s.member_name) - state.members)


def members_complete(code: str, state: State, added: list[str], written: list[Parsed]) -> bool:
    replaced = {local_id for local_id, _, _, _ in written}
    missing = sorted({name for local_id, name in state.unlisted if local_id not in replaced}.difference(added))
    if not missing:
        return True
    print(f'入れ済みの発言の議員のうち {len(missing)} 人が議員の表に無い（{"、".join(name[:20] for name in missing[:10])}{" ほか" if len(missing) > 10 else ""}）。'
          f'何も書かない。先に `minutes:members -- --jurisdiction {code}` で議員の表を埋める。'
          '議員の名前でないものが混ざっていれば、読み方を直して --reparse で入れ替える', file=sys.stderr)
    return False


def members_confirmed(added: list[str], add_members: bool) -> bool:
    if not added or add_members:
        return True
    print(f'議員の表に無い名前が {len(added)} 人いる（{"、".join(added)}）。何も書かない。'
          '議員の名前なら --add-members を付けて流し直す。名前でないものが混ざっていれば、読み方を直す', file=sys.stderr)
    return False


def split_speakers(source, parsed: list[Parsed], known: set[str]) -> bool:
    unmatched = assign(source.speakers, [(m.kind, m.head_roles, sp) for _, m, sp, _ in parsed], known)
    official = [s for _, _, sp, _ in parsed for s in sp if s.speaker_kind == 'official']
    named = sum(1 for s in official if s.speaker_name)
    print(f'区側の発言 {len(official)}: 役職と名前 {named}、役職だけ {sum(1 for s in official if s.speaker_role and not s.speaker_name)}、'
          f'読めない話し手 {len(unmatched)}（議員・進行も含む）', flush=True)
    if not unmatched:
        return True
    counts = Counter(s.speaker_label for s in unmatched)
    first: dict[str, str] = {}
    local_ids = {m.meeting_id: local_id for local_id, m, _, _ in parsed}
    for s in unmatched:
        first.setdefault(s.speaker_label, local_ids[s.meeting_id])
    print(f'宣言したルール（本会議 {source.speakers.plenary}・委員会 {source.speakers.committee}）に当たらない区側の印字か、役職も番号も無い議員・進行の印字が'
          f' {len(counts)} 種ある。何も書かない。区側は、印字の形が違えば jurisdictions/{source.code}.json の speakers にルールを足し、'
          '役職が一覧に無いだけなら speakers.roles にその役職を足す。議員・進行は、役職が本文の頭に残っていないか見て読み方を直す', file=sys.stderr)
    for label, n in counts.most_common():
        print(f'  {label}  {n} 件（{first[label]} ほか）', file=sys.stderr)
    return False


def show_roles(parsed: list[Parsed]) -> None:
    roles: Counter[str] = Counter()
    example: dict[str, str] = {}
    for _, _, speeches, _ in parsed:
        for s in speeches:
            if s.speaker_role:
                roles[s.speaker_role] += 1
                example.setdefault(s.speaker_role, f'{s.speaker_label} → {s.speaker_role}・{s.speaker_name or "（名前なし）"}')
    for role, n in roles.most_common():
        print(f'  {role}  {n} 件  例: {example[role]}')


def moved_urls(source, state: State, rows: dict[str, ledger.Row], listed: list[str]) -> dict[str, str]:
    urls = {i: source.url(i) for i in listed if i in state.meetings}
    return {i: url for i, url in urls.items()
            if {ledger.row_url(state.meetings[i].source_url), *([rows[i].url] if i in rows else [])} != {ledger.row_url(url)}}


def redated(state: State, parsed: list[Parsed]) -> list[str]:
    return [i for i, m, _, _ in parsed if i in state.meetings and state.meetings[i].held_on != m.held_on]


def reparse(d1: D1, source, state: State, known: set[str], dry_run: bool, add_members: bool) -> int:
    pages: list[tuple[str, str, bool]] = []
    gone: list[str] = []
    for i in sorted(state.meetings):
        if i not in known:
            gone.append(i)
            print(f'  飛ばす: {i}: 台帳にもサイトの一覧にも無い。D1 の会議は残す', flush=True)
            continue
        try:
            pages.append((i, fetch(source, i, False), False))
        except Unreadable as error:
            gone.append(i)
            print(f'  飛ばす: {error}。手元に写しも無い。D1 の会議は残す', flush=True)
    members = state.members.union(*(source.roster(page) for _, page, _ in pages))
    parsed, skipped = parse_all(source, pages, members)
    if not split_speakers(source, parsed, state.roles):
        return 1
    current = read_speakers(d1, [m.meeting_id for _, m, _, _ in parsed])
    statements: list[str] = []
    differ: list[str] = []
    written: list[Parsed] = []
    other_day = set(redated(state, parsed))
    renamed: Counter[tuple[str | None, str | None]] = Counter()
    reprinted: list[str] = []
    for item in parsed:
        local_id, meeting, speeches, _ = item
        rows = current.get(meeting.meeting_id, [])
        same_page = state.meetings[local_id].content_hash == meeting.content_hash
        if (local_id in other_day or [s.speaker_kind for s in speeches] != [r[1] for r in rows]
                or not same_page and [s.speaker_label for s in speeches] != [r[0] for r in rows]):
            differ.append(local_id)
            continue
        written.append(item)
        for s, r in zip(speeches, rows):
            printed = same_page and (s.speaker_label, s.body) != (r[0], r[5])
            if printed or (s.speaker_role, s.speaker_name, s.member_name) != tuple(r[2:5]):
                statements.append(speaker_statement(s, printed))
                if printed:
                    reprinted.append(f'{r[0]} {r[5][:20]!r} → {s.speaker_label} {s.body[:20]!r}（本文 {len(r[5])} → {len(s.body)} 字）')
                if s.member_name != r[4]:
                    renamed[(r[4], s.member_name)] += 1
    print(f'読み直した会議 {len(parsed)}（本文の取れない会議 {len(skipped)}、サイトの一覧に無く写しも無い会議 {len(gone)}）。'
          f'書き換える発言 {len(statements)}（うち議員の名前が変わる発言 {sum(renamed.values())}、印字か本文が変わる発言 {len(reprinted)}）。'
          f'開催日・区分・発言の数が D1 と違うか、写しが D1 の版と違って印字も違うので書かない会議 {len(differ)}', flush=True)
    for local_id in differ[:20]:
        print(f'  ≠ {local_id}（--refetch {local_id} で入れ替える）')
    added = new_members(state, members, written)
    print(f'議員の表に足す議員 {len(added)}{"".join(f"、{name}" for name in added)}')
    complete = members_complete(source.code, state, added, written)
    if dry_run:
        for (old, new), n in renamed.most_common():
            shown = old if old is None or len(old) <= 20 else f'{old[:20]}…（{len(old)} 字）'
            print(f'  議員の名前 {shown or "（空）"} → {new or "（空）"}  {n} 件')
        for shown in reprinted[:10]:
            print(f'  印字か本文 {shown}')
        show_roles(parsed)
        return 0
    if not complete or not members_confirmed(added, add_members):
        return 1
    write(d1, [member_statement(source.code, name) for name in added] + statements)
    print(f'書いた: 発言 {len(statements)}、議員 {len(added)} / cf {d1.calls} 回')
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--database-id', help='会議録の D1（fudoki-assembly）の database id（本番）')
    target.add_argument('--local', action='store_true', help='ローカルの D1（miniflare）に書く')
    parser.add_argument('--persist-to', type=Path, default=LOCAL_PERSIST_TO, help='--local の状態の置き場')
    parser.add_argument('--jurisdiction', required=True, choices=CODES, help='自治体コード（131024 中央区など）')
    parser.add_argument('--refetch', action='append', default=[], help='入れ済みの会議を取り直す（例 r08_yosan20260305）')
    parser.add_argument('--reparse', action='store_true',
                        help='入れ済みの会議を手元の写しから読み直し、話し手の役職と名前（議員も）と、写しが D1 の版と同じ会議では印字と本文も書く（写しが無い会議は取りに行き、サイトの一覧にも無ければ飛ばす）')
    parser.add_argument('--add-members', action='store_true', help='議員の表に無い名前を足して書く（付けないと、名前を出して何も書かずに止まる）')
    parser.add_argument('--dry-run', action='store_true', help='書き込みはせず、差分だけ出す（--reparse が無ければ会議録の取得もしない）')
    args = parser.parse_args()

    try:
        since = ledger.since(args.jurisdiction)
    except ValueError as error:
        parser.error(str(error))
    source = reader(args.jurisdiction)
    d1 = D1(LOCAL_DATABASE_ID if args.local else args.database_id, args.local, args.persist_to)
    target_name = 'ローカルの D1' if args.local else '本番の D1'

    check_tables(d1)
    rows = ledger.read(source.code)
    listed = source.list_ids(reiwa(since))
    known = {*rows, *listed}
    state = read_state(d1, source.code, {meeting_id(source.code, i): i for i in known})
    if args.reparse:
        return reparse(d1, source, state, known, args.dry_run, args.add_members)
    for local_id in args.refetch:
        if local_id not in state.meetings:
            parser.error(f'--refetch {local_id} は {target_name} にまだ入っていない。'
                         '新しい会議は --refetch を外して流す（minutes_selection の since がその会議の年を含むこと）')
    added = [i for i in listed if i not in state.meetings]
    refetch = list(args.refetch)
    moved = moved_urls(source, state, {} if args.local else rows, listed)
    unlisted = sorted(i for i in state.meetings if i not in listed)
    print(f'{target_name}: 入れ済み {len(state.meetings)} 会議。サイトの一覧 {len(listed)} 会議のうち、'
          f'新しい会議 {len(added)}、取り直し {len(refetch)}、出典の URL が変わった会議 {len(moved)}。'
          f'入れ済みでサイトの一覧に無い会議 {len(unlisted)}', flush=True)
    if args.dry_run:
        for i in added:
            print(f'  + {i}')
        for i in refetch:
            print(f'  ~ {i}')
        for i, url in moved.items():
            print(f'  URL {i} → {ledger.row_url(url)}')
        for i in unlisted:
            print(f'  一覧に無い: {i}（{state.meetings[i].held_on}）')
        missing, extra, differ = ledger.compare(rows, {i: m.content_hash for i, m in state.meetings.items()})
        print(f'台帳と{target_name}の食い違い: 台帳に無い会議 {len(missing)}、{target_name}に無い会議 {len(extra)}、content_hash が違う会議 {len(differ)}')
        for label, ids in (('台帳に無い', missing), (f'{target_name}に無い', extra), ('content_hash が違う', differ)):
            for i in ids[:20]:
                print(f'  {label}: {i}')
        members_complete(source.code, state, [], [])
        return 0
    if not added and not refetch and not moved:
        print('差分なし。何も書かない')
        return 0

    pages = [(i, fetch(source, i, False), False) for i in added] + [(i, fetch(source, i, True), True) for i in refetch]

    members = state.members.union(*(source.roster(page) for _, page, _ in pages))
    parsed, skipped = parse_all(source, pages, members)
    if other_day := redated(state, parsed):
        print(f'取り直した会議録の開催日が D1 と違う（{"、".join(other_day)}）。別の会議かもしれないので何も書かない', file=sys.stderr)
        return 1
    same_page = {m.meeting_id for i, m, _, replace in parsed if replace and state.meetings[i].content_hash == m.content_hash}
    current = read_speakers(d1, sorted(same_page))
    changed = [p for p in parsed if p[1].meeting_id not in same_page
               or [(s.speaker_label, s.speaker_kind) for s in p[2]] != [r[:2] for r in current.get(p[1].meeting_id, [])]]
    unchanged = len(parsed) - len(changed)
    if not split_speakers(source, changed, state.roles):
        return 1

    added_members = new_members(state, members, changed)
    if not members_complete(source.code, state, added_members, changed) or not members_confirmed(added_members, args.add_members):
        return 1
    statements = [member_statement(source.code, name) for name in added_members]
    statements += [url_statement(meeting_id(source.code, i), url) for i, url in moved.items()]
    speech_count = unresolved = 0
    for _, meeting, speeches, replace in changed:
        statements += meeting_statements(meeting, speeches, replace)
        speech_count += len(speeches)
        unresolved += sum(1 for s in speeches if s.speaker_kind == 'member' and not s.member_name)
    if not statements:
        print(f'取り直した {unchanged} 会議はどれも変わっていない。何も書かない')
        return 0

    write(d1, statements)
    if not args.local:
        for local_id, url in moved.items():
            if local_id in rows:
                rows[local_id] = ledger.Row(local_id, ledger.row_url(url), rows[local_id].sha)
        for local_id, meeting, _, _ in changed:
            rows[local_id] = ledger.Row(local_id, ledger.row_url(meeting.source_url), meeting.content_hash)
        ledger.write(source.code, rows)
        print(f'台帳 {ledger.path(source.code).relative_to(PIPELINE.parent)} に {len({*moved, *(p[0] for p in changed)})} 会議を書いた。PR にして残す')
    print(f'{target_name} に書いた: 会議 {len(changed)}、発言 {speech_count}、議員 {len(added_members)}、出典の URL {len(moved)}'
          f'（変わらず飛ばした取り直し {unchanged}、本文の取れない会議 {len(skipped)}、議員の発言で名前が決まらなかったもの {unresolved}）/ cf {d1.calls} 回')
    return 0


if __name__ == '__main__':
    sys.exit(main())
