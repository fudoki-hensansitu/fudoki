from __future__ import annotations

import time
from typing import Iterator

from ingestion.minutes.common import Meeting, Member, Speech, State
from serving import contract
from serving.sync_d1 import D1, literal, pack

BATCH_INTERVAL_SECONDS = 2.0
READ_MEETINGS_PER_STATEMENT = 100

MEETING = 'assembly_meeting'
SPEECH = 'assembly_speech'
MEMBER = 'assembly_member'
MEMBER_COLUMNS = ('jurisdiction_code', 'name', 'surname', 'given')
COLUMNS = {MEETING: Meeting.COLUMNS, SPEECH: Speech.COLUMNS, MEMBER: MEMBER_COLUMNS}

SPEAKER_COLUMNS = ('speaker_role', 'speaker_name')


def check_tables(d1: D1, dry_run: bool) -> bool:
    specs = contract.tables()
    results = d1.batch([{'sql': f'select "name" from pragma_table_info({literal(t)})'} for t in COLUMNS])
    ready = True
    for (table, columns), result in zip(COLUMNS.items(), results):
        declared = tuple(c['name'] for c in specs[table]['columns'])
        if declared != columns:
            raise SystemExit(f'{table}: yml の列 {declared} と minutes_d1.py の列 {columns} が違う。両方を同じにする')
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
    return f'"meeting_id" >= {literal(code + ":")} and "meeting_id" < {literal(code + ";")}'


def read_state(d1: D1, code: str, speakers: bool = True) -> State:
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


def member_statement(code: str, name: str, member: Member) -> str:
    return row(MEMBER, {'jurisdiction_code': code, 'name': name, 'surname': member.surname, 'given': member.given}, 'insert or ignore')


def meeting_statements(meeting: Meeting, speeches: list[Speech], replace: bool) -> Iterator[str]:
    if replace:
        yield f'delete from "{MEETING}" where "meeting_id" = {literal(meeting.meeting_id)}'
    yield f'delete from "{SPEECH}" where "meeting_id" = {literal(meeting.meeting_id)}'
    for s in speeches:
        yield row(SPEECH, s)
    yield row(MEETING, meeting)


def speaker_statement(s: Speech) -> str:
    return (f'update "{SPEECH}" set "speaker_role" = {literal(s.speaker_role)},'
            f' "speaker_name" = {literal(s.speaker_name)}'
            f' where "meeting_id" = {literal(s.meeting_id)} and "seq" = {s.seq}')


def write(d1: D1, statements: list[str]) -> None:
    for batch in pack(iter(statements)):
        d1.batch(batch)
        time.sleep(BATCH_INTERVAL_SECONDS)
