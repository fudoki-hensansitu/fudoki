"""議会の会議録を発言単位に切って、D1 に差分で書く（手元で人が流す。CI・Actions では回さない）。

    bun run --cwd pipeline assembly:ingest -- --local --jurisdiction 131024             # ローカルの D1 に、まだ無い会議を足す
    bun run --cwd pipeline assembly:ingest -- --database-id <id> --jurisdiction 131024  # 本番の D1 に、まだ無い会議を足す
    bun run --cwd pipeline assembly:ingest -- --local --jurisdiction 131024 --dry-run   # 差分だけ出す（会議の一覧は取りに行くが、会議録の取得と書き込みはしない）
    bun run --cwd pipeline assembly:ingest -- --local --jurisdiction 131024 --from 6    # 令和6年から今年まで（既定）
    bun run --cwd pipeline assembly:ingest -- --local --jurisdiction 131024 --refetch r08_yosan20260319   # 入れ済みの会議を取り直し、変わっていれば入れ替える
    bun run --cwd pipeline assembly:ingest -- --local --jurisdiction 131024 --reparse --dry-run   # 入れ済みの会議を手元の写しから読み直し、区側の役職と名前の差だけ出す（--dry-run を外すと書く）

- 入れる先の D1 にまだ無い会議だけを議会のサイトから取り、その分だけ書く。差分が無ければ一覧を見るだけで書き込みは0。
- 取った HTML は `pipeline/.cache/assembly/<自治体コード>/raw/` に置き、取り直すとき以外はサイトへ行かない。
- 表は D1 にだけ置き、dbt・marts・serving/sync_d1.py を通さない（議会の表は sync_d1.py の対象外なので、同期は触らない）。
  表と列は dbt の `models/d1/_sources.yml` が宣言し、`apps/api/migrations` が作る（ADR 0057・0058・0060）。この script は表を作らず、D1 の列が yml と違えば書く前に止まる。
- 推定でしか決まらない項目（問いと答えの対応・款）は持たない。議員のフルネームは印字・名簿・出席者の欄で1人に決まるときだけ入れる（ADR 0054）。
- 区側の話し手の役職と名前は、議会ごとに宣言した印字のルール（`speakers.py`）で分ける。宣言したどのルールにも当たらない印字があれば、何も書かずに止まる（ADR 0060）。
- 同じ D1 に同時に2本流さない（差分は流し始めの D1 の中身から決めるので、並ぶと同じ会議を二重に書く）。
- 会議録のシステムは自治体ごとに違うので、読み方はシステムごとの module に置く（中央区は `chuo.py`、kensakusystem.jp は `kensaku.py`、VOICES は `voices.py`、島しょの村の PDF は `islands.py`）。
- DiscussNet（ssp.kaigiroku.net）は robots.txt が /tenant/ 以外を禁じ、会議録を返す API（/dnp/search/）も禁止に入るので取らない（新宿・墨田・渋谷・北・荒川・練馬・立川・青梅・昭島・小平・東大和・清瀬・武蔵村山・瑞穂・小笠原、2026-11-25 確認）。
"""
from __future__ import annotations

import argparse
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Iterator

from assembly.chuo import Chuo
from assembly.islands import ISLANDS
from assembly.common import Meeting, Member, Speech, State, Unreadable
from assembly.kensaku import KENSAKU
from assembly.speakers import assign
from assembly.voices import VOICES
from serving import contract
from serving.sync_d1 import D1, LOCAL_DATABASE_ID, LOCAL_PERSIST_TO, literal, pack

PIPELINE = Path(__file__).resolve().parents[1]
CACHE = PIPELINE / '.cache/assembly'
BATCH_INTERVAL_SECONDS = 2.0
READ_MEETINGS_PER_STATEMENT = 100

MEETING = 'assembly_meeting'
SPEECH = 'assembly_speech'
MEMBER = 'assembly_member'
MEMBER_COLUMNS = ('jurisdiction_code', 'name', 'surname', 'given')
COLUMNS = {MEETING: Meeting.COLUMNS, SPEECH: Speech.COLUMNS, MEMBER: MEMBER_COLUMNS}

SOURCES = {s.code: s for s in [Chuo(), *KENSAKU, *VOICES, *ISLANDS]}

Parsed = tuple[str, Meeting, list[Speech], bool]  # (会議の ID, 会議, 発言, 入れ替えか)


# ---- D1 ----

# 役職と名前の列（migration 0008）。当たる前の D1 でも --reparse --dry-run で分け方を確かめられるようにする
SPEAKER_COLUMNS = ('speaker_role', 'speaker_name')


def check_tables(d1: D1, dry_run: bool) -> bool:
    """D1 の列が yml（dbt の models/d1/_sources.yml）と、この script が書く列と同じか。違えば書く前に止める。
    --dry-run で、違いが役職と名前の列が無いことだけなら偽を返して続ける（読むときにその列を NULL とみなす）。"""
    specs = contract.tables()
    results = d1.batch([{'sql': f'select "name" from pragma_table_info({literal(t)})'} for t in COLUMNS])
    ready = True
    for (table, columns), result in zip(COLUMNS.items(), results):
        declared = tuple(c['name'] for c in specs[table]['columns'])
        if declared != columns:
            raise SystemExit(f'{table}: yml の列 {declared} と ingest.py の列 {columns} が違う。両方を同じにする')
        got = tuple(r[0] for r in result['results']['rows'])
        if got == declared:
            continue
        if dry_run and table == SPEECH and got == tuple(c for c in declared if c not in SPEAKER_COLUMNS):
            print(f'{table} に役職と名前の列がまだ無い（migration 0008 が当たっていない）。入れ済みの役職と名前を空とみなして差分を出す', flush=True)
            ready = False
            continue
        raise SystemExit(f'{table}: D1 の列 {got} が yml の列 {declared} と違う。当たっていない migration を'
                         ' `cf d1 migrations apply <db> --dir apps/api/migrations`（手元は --local）で当ててから流し直す')
    return ready


def meeting_range(code: str) -> str:
    """その自治体の会議（meeting_id が「131024:」で始まる）。主キーの索引で引けるよう、like でなく範囲で書く。"""
    return f'"meeting_id" >= {literal(code + ":")} and "meeting_id" < {literal(code + ";")}'


def read_state(d1: D1, code: str, speakers: bool = True) -> State:
    """speakers が偽なら役職と名前の列がまだ無いので、入れ済みの役職を読まない。"""
    roles = (f'select distinct "speaker_role" from "{SPEECH}" where {meeting_range(code)}'
             " and \"speaker_kind\" = 'official' and \"speaker_role\" is not null") if speakers else 'select 1 where 0'
    results = d1.batch([
        {'sql': f'select "meeting_id", "content_hash" from "{MEETING}" where "jurisdiction_code" = {literal(code)}'},
        {'sql': f'select "name", "surname", "given" from "{MEMBER}" where "jurisdiction_code" = {literal(code)}'},
        {'sql': roles},
    ])
    state = State()
    prefix = f'{code}:'
    for meeting_id, content_hash in results[0]['results']['rows']:
        state.meetings[meeting_id.removeprefix(prefix)] = content_hash
    for name, surname, given in results[1]['results']['rows']:
        state.members[name] = Member(surname, given)
    state.roles = {r[0] for r in results[2]['results']['rows']}
    return state


def read_speakers(d1: D1, meeting_ids: list[str], speakers: bool = True) -> dict[str, list[tuple]]:
    """入れ済みの会議ごとの (印字, 区分, 役職, 名前) を発言の順に。speakers が偽なら役職と名前は NULL。"""
    columns = '"speaker_role", "speaker_name"' if speakers else 'NULL, NULL'
    out: dict[str, list[tuple]] = {}
    for i in range(0, len(meeting_ids), READ_MEETINGS_PER_STATEMENT):
        chunk = ', '.join(literal(m) for m in meeting_ids[i:i + READ_MEETINGS_PER_STATEMENT])
        result = d1.batch([{'sql': f'select "meeting_id", "speaker_label", "speaker_kind", {columns}'
                                   f' from "{SPEECH}" where "meeting_id" in ({chunk}) order by "meeting_id", "seq"'}])
        for meeting_id, *rest in result[0]['results']['rows']:
            out.setdefault(meeting_id, []).append(tuple(rest))
    return out


def row(table: str, values: object, verb: str = 'insert') -> str:
    names = COLUMNS[table]
    data = values if isinstance(values, dict) else {k: getattr(values, k) for k in names}
    cols = ', '.join(f'"{k}"' for k in names)
    return f'{verb} into "{table}" ({cols}) values ({", ".join(literal(data[k]) for k in names)})'


def meeting_statements(meeting: Meeting, speeches: list[Speech], replace: bool) -> Iterator[str]:
    """会議の行は発言の後に書く。batch をまたいで途中で止まっても、会議の行が無ければ次の回にその会議を取り直し、
    先頭の delete が書きかけの発言を消す（消す行が無ければ書き込みにならない）。"""
    if replace:
        yield f'delete from "{MEETING}" where "meeting_id" = {literal(meeting.meeting_id)}'
    yield f'delete from "{SPEECH}" where "meeting_id" = {literal(meeting.meeting_id)}'
    for s in speeches:
        yield row(SPEECH, s)
    yield row(MEETING, meeting)


def write(d1: D1, statements: list[str]) -> None:
    for batch in pack(iter(statements)):
        d1.batch(batch)
        # 続けて書くと D1 が overloaded（429）を返し、同じ D1 を読む API まで止まる。batch の間を空ける
        time.sleep(BATCH_INTERVAL_SECONDS)


# ---- 読む ----

def fetch(source, local_id: str, force: bool) -> str:
    file = CACHE / source.code / 'raw' / f'{local_id}.html'
    if not force and file.exists():
        return file.read_text(encoding='utf-8')
    page = source.download(local_id)
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(page, encoding='utf-8')
    return page


def parse_all(source, pages: list[tuple[str, str, bool]], members: dict[str, Member]) -> tuple[list[Parsed], list[str]]:
    parsed: list[Parsed] = []
    skipped: list[str] = []
    for local_id, page, replace in pages:
        try:
            meeting, speeches = source.parse(local_id, page, members)
        except Unreadable as error:
            skipped.append(local_id)
            print(f'  飛ばす: {error}', flush=True)
            continue
        parsed.append((local_id, meeting, speeches, replace))
    return parsed, skipped


def split_speakers(source, parsed: list[Parsed], known: set[str]) -> bool:
    """区側の発言を宣言したルールで分ける。当たらない印字があれば並べて偽を返す（呼び手は何も書かない）。"""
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
          f' {len(counts)} 種ある。何も書かない。印字の形が違えばその議会の Speakers にルールを足し、'
          '役職が一覧に無いだけなら Speakers.roles にその役職を足す', file=sys.stderr)
    for label, n in counts.most_common():
        print(f'  {label}  {n} 件（{first[label]} ほか）', file=sys.stderr)
    return False


def show_roles(parsed: list[Parsed]) -> None:
    """分けた役職と、その例。目で確かめる用。"""
    roles: Counter[str] = Counter()
    example: dict[str, str] = {}
    for _, _, speeches, _ in parsed:
        for s in speeches:
            if s.speaker_role:
                roles[s.speaker_role] += 1
                example.setdefault(s.speaker_role, f'{s.speaker_label} → {s.speaker_role}・{s.speaker_name or "（名前なし）"}')
    for role, n in roles.most_common():
        print(f'  {role}  {n} 件  例: {example[role]}')


# ---- main ----

def reparse(d1: D1, source, state: State, dry_run: bool, speakers: bool = True) -> int:
    """入れ済みの会議を手元の写しから読み直し、区側の役職と名前だけを書く。印字・区分・発言の数が D1 と違う会議は
    書かずに出す（読み方が変わった会議は --refetch で入れ替える）。"""
    pages = [(i, fetch(source, i, False), False) for i in sorted(state.meetings)]
    members = dict(state.members)
    for _, page, _ in pages:
        for name, member in source.roster(page).items():
            members.setdefault(name, member)
    parsed, skipped = parse_all(source, pages, members)
    if not split_speakers(source, parsed, state.roles):
        return 1
    current = read_speakers(d1, [m.meeting_id for _, m, _, _ in parsed], speakers)
    statements: list[str] = []
    differ: list[str] = []
    for local_id, meeting, speeches, _ in parsed:
        rows = current.get(meeting.meeting_id, [])
        if [(s.speaker_label, s.speaker_kind) for s in speeches] != [r[:2] for r in rows]:
            differ.append(local_id)
            continue
        for s, r in zip(speeches, rows):
            if (s.speaker_role, s.speaker_name) != tuple(r[2:]):
                statements.append(f'update "{SPEECH}" set "speaker_role" = {literal(s.speaker_role)},'
                                  f' "speaker_name" = {literal(s.speaker_name)}'
                                  f' where "meeting_id" = {literal(s.meeting_id)} and "seq" = {s.seq}')
    print(f'読み直した会議 {len(parsed)}（本文の取れない会議 {len(skipped)}）。役職と名前を書き換える発言 {len(statements)}。'
          f'印字・区分・発言の数が D1 と違うので書かない会議 {len(differ)}', flush=True)
    for local_id in differ[:20]:
        print(f'  ≠ {local_id}（--refetch {local_id} で入れ替える）')
    if dry_run:
        show_roles(parsed)
        return 0
    write(d1, statements)
    print(f'書いた: 発言 {len(statements)} / cf {d1.calls} 回')
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--database-id', help='D1 の database id（本番）')
    target.add_argument('--local', action='store_true', help='ローカルの D1（miniflare）に書く')
    parser.add_argument('--persist-to', type=Path, default=LOCAL_PERSIST_TO, help='--local の状態の置き場')
    parser.add_argument('--jurisdiction', required=True, choices=sorted(SOURCES), help='自治体コード（131024 中央区など）')
    parser.add_argument('--from', dest='from_reiwa', type=int, default=6, help='令和の何年から見るか')
    parser.add_argument('--refetch', action='append', default=[], help='入れ済みの会議を取り直す（例 r08_yosan20260305）')
    parser.add_argument('--reparse', action='store_true',
                        help='入れ済みの会議を手元の写しから読み直し、区側の役職と名前だけを書く（写しが無い会議は取りに行く）')
    parser.add_argument('--dry-run', action='store_true', help='書き込みはせず、差分だけ出す（--reparse が無ければ会議録の取得もしない）')
    args = parser.parse_args()

    source = SOURCES[args.jurisdiction]
    d1 = D1(LOCAL_DATABASE_ID if args.local else args.database_id, args.local, args.persist_to)
    target_name = 'ローカルの D1' if args.local else '本番の D1'

    ready = check_tables(d1, args.dry_run)
    state = read_state(d1, source.code, ready)
    listed = source.list_ids(args.from_reiwa)  # 取りに行くシステムは一覧で会議録の題・token を覚えるので、読み直しでも引く
    if args.reparse:
        return reparse(d1, source, state, args.dry_run, ready)
    for local_id in args.refetch:
        if local_id not in state.meetings:
            parser.error(f'--refetch {local_id} は {target_name} にまだ入っていない。'
                         '新しい会議は --refetch を外して流す（--from がその会議の年を含むこと）')
    added = [i for i in listed if i not in state.meetings]
    refetch = list(args.refetch)
    print(f'{target_name}: 入れ済み {len(state.meetings)} 会議。サイトの一覧 {len(listed)} 会議のうち、'
          f'新しい会議 {len(added)}、取り直し {len(refetch)}', flush=True)
    if args.dry_run:
        for i in added:
            print(f'  + {i}')
        for i in refetch:
            print(f'  ~ {i}')
        return 0
    if not added and not refetch:
        print('差分なし。何も書かない')
        return 0

    pages = [(i, fetch(source, i, False), False) for i in added] + [(i, fetch(source, i, True), True) for i in refetch]

    # 名簿は D1 に入れ済みの議員に、今回取った本会議の出席議員を足したもの
    members = dict(state.members)
    new_members: dict[str, Member] = {}
    for _, page, _ in pages:
        for name, member in source.roster(page).items():
            if name not in members:
                members[name] = new_members[name] = member

    parsed, skipped = parse_all(source, pages, members)
    # 頁が同じでも、読み方が変わって印字か区分が D1 と違う会議は入れ替える（--reparse が書かずに出す会議）
    same_page = {m.meeting_id for i, m, _, replace in parsed if replace and state.meetings.get(i) == m.content_hash}
    current = read_speakers(d1, sorted(same_page))
    changed = [p for p in parsed if p[1].meeting_id not in same_page
               or [(s.speaker_label, s.speaker_kind) for s in p[2]] != [r[:2] for r in current.get(p[1].meeting_id, [])]]
    unchanged = len(parsed) - len(changed)
    if not split_speakers(source, changed, state.roles):
        return 1

    statements = [row(MEMBER, {'jurisdiction_code': source.code, 'name': n, 'surname': m.surname, 'given': m.given}, 'insert or ignore')
                  for n, m in new_members.items()]
    speech_count = unresolved = 0
    for _, meeting, speeches, replace in changed:
        statements += meeting_statements(meeting, speeches, replace)
        speech_count += len(speeches)
        unresolved += sum(1 for s in speeches if s.speaker_kind == 'member' and not s.member_name)
    if not statements:
        print(f'取り直した {unchanged} 会議はどれも変わっていない。何も書かない')
        return 0

    write(d1, statements)
    print(f'{target_name} に書いた: 会議 {len(changed)}、発言 {speech_count}、議員 {len(new_members)}'
          f'（変わらず飛ばした取り直し {unchanged}、本文の取れない会議 {len(skipped)}、議員の発言で名前が決まらなかったもの {unresolved}）/ cf {d1.calls} 回')
    return 0


if __name__ == '__main__':
    sys.exit(main())
