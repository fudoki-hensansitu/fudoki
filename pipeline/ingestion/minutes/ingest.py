"""議会の会議録を発言単位に切って、D1 に差分で書く（手元で人が流す。CI・Actions では回さない）。

    bun run --cwd pipeline minutes:ingest -- --local --jurisdiction 131024             # ローカルの D1 に、まだ無い会議を足す
    bun run --cwd pipeline minutes:ingest -- --database-id <id> --jurisdiction 131024  # 本番の会議録の D1（fudoki-assembly）に、まだ無い会議を足す
    bun run --cwd pipeline minutes:ingest -- --local --jurisdiction 131024 --dry-run   # 差分と、台帳と D1 の食い違いだけ出す（会議の一覧は取りに行くが、会議録の取得と書き込みはしない）
    bun run --cwd pipeline minutes:ingest -- --local --jurisdiction 131024 --refetch r08_yosan20260319   # 入れ済みの会議を取り直し、変わっていれば入れ替える
    bun run --cwd pipeline minutes:ingest -- --local --jurisdiction 131024 --reparse --dry-run   # 入れ済みの会議を手元の写しから読み直し、話し手の役職と名前（議員も）の差だけ出す（--dry-run を外すと書く）

- 取る議会と見始める年は `source_selection/<自治体コード>.json` の `minutes_selection`（selected のときだけ流せる、`since` の年から今年まで）。
- 入れる先の D1 にまだ無い会議だけを議会のサイトから取り、その分だけ書く。差分が無ければ一覧を見るだけで書き込みは0。
- 本番の D1 に書いた会議は、会議録の URL（kensakusystem のセッションの Code= は外す）と content_hash を台帳 `source_selection/minutes/<自治体コード>.jsonl` に足す・書き換える。台帳の変更は PR にして残す。--reparse は台帳を触らない。
- 取った HTML は `pipeline/.cache/assembly/<自治体コード>/raw/` に置き、取り直すとき以外はサイトへ行かない。
- 表は D1 にだけ置き、dbt・marts・serving/sync_d1.py を通さない（議会の表は sync_d1.py の対象外なので、同期は触らない）。
  表は予算・決算の D1（fudoki-api）と分けた会議録の D1（fudoki-assembly）に置く。表と列は dbt の `models/d1/_sources.yml` が宣言し、`apps/api/migrations-assembly` が作る。D1 を読み書きするのは `serving/minutes_d1.py` で、表を作らず、D1 の列が yml と違えば書く前に止まる。
- 推定でしか決まらない項目（問いと答えの対応・款）は持たない。議員のフルネームは印字・名簿・出席者の欄で1人に決まるときだけ入れる。
- 発言の話し手が1人の議員に決まれば、その議員も ID（自治体コードとフルネームの UUIDv5、common.py の member_id）と一緒に、発言より先に書く。入れ済みの発言の議員が議員の表に揃っていなければ、何も書かずに止まる。埋めるのは `minutes:members`。
- 区側の話し手の役職と名前は、議会ごとに宣言した印字のルール（`jurisdictions/<自治体コード>.json` の `speakers`、分け方は `speakers.py`）で分ける。宣言したどのルールにも当たらない印字があれば、何も書かずに止まる。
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
from ingestion.minutes.common import Meeting, Speech, State, Unreadable, reiwa
from ingestion.minutes.readers import CODES, reader
from ingestion.minutes.speakers import assign
from serving.minutes_d1 import (LOCAL_DATABASE_ID, check_tables, meeting_statements, member_statement, read_speakers,
                                read_state, speaker_statement, write)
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
    return page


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


def split_speakers(source, parsed: list[Parsed], known: set[str]) -> bool:
    unmatched = assign(source.speakers, [(m.kind, m.head_roles, sp) for _, m, sp, _ in parsed], known)
    official = [s for _, _, sp, _ in parsed for s in sp if s.speaker_kind == 'official']
    named = sum(1 for s in official if s.speaker_name)
    print(f'区側の発言 {len(official)}: 役職と名前 {named}、役職だけ {len(official) - named - len(unmatched)}、'
          f'ルールに当たらない {len(unmatched)}', flush=True)
    if not unmatched:
        return True
    counts = Counter(s.speaker_label for s in unmatched)
    first: dict[str, str] = {}
    for s in unmatched:
        first.setdefault(s.speaker_label, s.meeting_id)
    print(f'宣言したルール（本会議 {source.speakers.plenary}・委員会 {source.speakers.committee}）に当たらない区側の印字が'
          f' {len(counts)} 種ある。何も書かない。印字の形が違えば jurisdictions/{source.code}.json の speakers にルールを足し、'
          '役職が一覧に無いだけなら speakers.roles にその役職を足す', file=sys.stderr)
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


def reparse(d1: D1, source, state: State, dry_run: bool) -> int:
    pages: list[tuple[str, str, bool]] = []
    gone: list[str] = []
    for i in sorted(state.meetings):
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
    renamed: Counter[tuple[str | None, str | None]] = Counter()
    for item in parsed:
        local_id, meeting, speeches, _ = item
        rows = current.get(meeting.meeting_id, [])
        if [(s.speaker_label, s.speaker_kind) for s in speeches] != [r[:2] for r in rows]:
            differ.append(local_id)
            continue
        written.append(item)
        for s, r in zip(speeches, rows):
            if (s.speaker_role, s.speaker_name, s.member_name) != tuple(r[2:]):
                statements.append(speaker_statement(s))
                if s.member_name != r[4]:
                    renamed[(r[4], s.member_name)] += 1
    print(f'読み直した会議 {len(parsed)}（本文の取れない会議 {len(skipped)}、サイトの一覧に無く写しも無い会議 {len(gone)}）。'
          f'書き換える発言 {len(statements)}（うち議員の名前が変わる発言 {sum(renamed.values())}）。'
          f'印字・区分・発言の数が D1 と違うので書かない会議 {len(differ)}', flush=True)
    for local_id in differ[:20]:
        print(f'  ≠ {local_id}（--refetch {local_id} で入れ替える）')
    added = new_members(state, members, written)
    print(f'議員の表に足す議員 {len(added)}{"".join(f"、{name}" for name in added)}')
    complete = members_complete(source.code, state, added, written)
    if dry_run:
        for (old, new), n in renamed.most_common():
            shown = old if old is None or len(old) <= 20 else f'{old[:20]}…（{len(old)} 字）'
            print(f'  議員の名前 {shown or "（空）"} → {new or "（空）"}  {n} 件')
        show_roles(parsed)
        return 0
    if not complete:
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
                        help='入れ済みの会議を手元の写しから読み直し、話し手の役職と名前（議員も）だけを書く（写しが無い会議は取りに行き、サイトの一覧にも無ければ飛ばす）')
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
    state = read_state(d1, source.code)
    listed = source.list_ids(reiwa(since))
    if args.reparse:
        return reparse(d1, source, state, args.dry_run)
    for local_id in args.refetch:
        if local_id not in state.meetings:
            parser.error(f'--refetch {local_id} は {target_name} にまだ入っていない。'
                         '新しい会議は --refetch を外して流す（minutes_selection の since がその会議の年を含むこと）')
    added = [i for i in listed if i not in state.meetings]
    refetch = list(args.refetch)
    print(f'{target_name}: 入れ済み {len(state.meetings)} 会議。サイトの一覧 {len(listed)} 会議のうち、'
          f'新しい会議 {len(added)}、取り直し {len(refetch)}', flush=True)
    if args.dry_run:
        for i in added:
            print(f'  + {i}')
        for i in refetch:
            print(f'  ~ {i}')
        missing, extra, differ = ledger.compare(ledger.read(source.code), state.meetings)
        print(f'台帳と{target_name}の食い違い: 台帳に無い会議 {len(missing)}、{target_name}に無い会議 {len(extra)}、content_hash が違う会議 {len(differ)}')
        for label, ids in (('台帳に無い', missing), (f'{target_name}に無い', extra), ('content_hash が違う', differ)):
            for i in ids[:20]:
                print(f'  {label}: {i}')
        members_complete(source.code, state, [], [])
        return 0
    if not added and not refetch:
        print('差分なし。何も書かない')
        return 0

    pages = [(i, fetch(source, i, False), False) for i in added] + [(i, fetch(source, i, True), True) for i in refetch]

    members = state.members.union(*(source.roster(page) for _, page, _ in pages))
    parsed, skipped = parse_all(source, pages, members)
    same_page = {m.meeting_id for i, m, _, replace in parsed if replace and state.meetings.get(i) == m.content_hash}
    current = read_speakers(d1, sorted(same_page))
    changed = [p for p in parsed if p[1].meeting_id not in same_page
               or [(s.speaker_label, s.speaker_kind) for s in p[2]] != [r[:2] for r in current.get(p[1].meeting_id, [])]]
    unchanged = len(parsed) - len(changed)
    if not split_speakers(source, changed, state.roles):
        return 1

    added_members = new_members(state, members, changed)
    if not members_complete(source.code, state, added_members, changed):
        return 1
    statements = [member_statement(source.code, name) for name in added_members]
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
        rows = ledger.read(source.code)
        for local_id, meeting, _, _ in changed:
            rows[local_id] = ledger.Row(local_id, ledger.row_url(meeting.source_url), meeting.content_hash)
        ledger.write(source.code, rows)
        print(f'台帳 {ledger.path(source.code).relative_to(PIPELINE.parent)} に {len(changed)} 会議を書いた。PR にして残す')
    print(f'{target_name} に書いた: 会議 {len(changed)}、発言 {speech_count}、議員 {len(added_members)}'
          f'（変わらず飛ばした取り直し {unchanged}、本文の取れない会議 {len(skipped)}、議員の発言で名前が決まらなかったもの {unresolved}）/ cf {d1.calls} 回')
    return 0


if __name__ == '__main__':
    sys.exit(main())
