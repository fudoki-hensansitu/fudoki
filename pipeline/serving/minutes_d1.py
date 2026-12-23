from __future__ import annotations

import time
from typing import Iterator

from ingestion.minutes.common import Meeting, Speech, State, Stored, member_id
from serving import contract
from serving.sync_d1 import D1, literal, pack

BATCH_INTERVAL_SECONDS = 2.0
READ_MEETINGS_PER_STATEMENT = 100

MEETING = 'assembly_meeting'
SPEECH = 'assembly_speech'
MEMBER = 'assembly_member'
MEMBER_COLUMNS = ('jurisdiction_code', 'name', 'member_id')
COLUMNS = {MEETING: Meeting.COLUMNS, SPEECH: Speech.COLUMNS, MEMBER: MEMBER_COLUMNS}

LOCAL_DATABASE_ID = 'b9cc47f6-3b1b-40ee-a752-b61c2e7e76ea'
MIGRATIONS = 'apps/api/migrations-assembly'


def check_tables(d1: D1) -> None:
    specs = contract.tables()
    results = d1.batch([{'sql': f'select "name" from pragma_table_info({literal(t)})'} for t in COLUMNS])
    for (table, columns), result in zip(COLUMNS.items(), results):
        declared = tuple(c['name'] for c in specs[table]['columns'])
        if declared != columns:
            raise SystemExit(f'{table}: yml の列 {declared} と minutes_d1.py の列 {columns} が違う。両方を同じにする')
        got = tuple(r[0] for r in result['results']['rows'])
        if got != declared:
            raise SystemExit(f'{table}: D1 の列 {got} が yml の列 {declared} と違う。当たっていない migration を'
                             f' `cf d1 migrations apply <db> --dir {MIGRATIONS}`（手元は --local）で当ててから流し直す')


def meetings_of(code: str) -> str:
    return f'"meeting_id" in (select "meeting_id" from "{MEETING}" where "jurisdiction_code" = {literal(code)})'


def read_state(d1: D1, code: str, local_ids: dict[str, str]) -> State:
    listed = f'select "name" from "{MEMBER}" where "jurisdiction_code" = {literal(code)} and "member_id" is not null'
    roles = (f'select distinct "speaker_role" from "{SPEECH}" where {meetings_of(code)}'
             " and \"speaker_kind\" = 'official' and \"speaker_role\" is not null")
    results = d1.batch([
        {'sql': f'select "meeting_id", "held_on", "source_url", "content_hash" from "{MEETING}" where "jurisdiction_code" = {literal(code)}'},
        {'sql': listed},
        {'sql': roles},
        {'sql': f'select "meeting_id", "member_name" from "{SPEECH}" where {meetings_of(code)} and "member_name" is not null'
                f' and "member_name" not in ({listed})'
                ' group by "meeting_id", "member_name"'},
    ])
    def local_id(meeting_id: str) -> str:
        return local_ids.get(meeting_id, meeting_id)

    state = State()
    for meeting_id, *stored in results[0]['results']['rows']:
        state.meetings[local_id(meeting_id)] = Stored(*stored)
    state.members = {r[0] for r in results[1]['results']['rows']}
    state.roles = {r[0] for r in results[2]['results']['rows']}
    state.unlisted = [(local_id(meeting_id), name) for meeting_id, name in results[3]['results']['rows']]
    return state


def read_speakers(d1: D1, meeting_ids: list[str]) -> dict[str, list[tuple]]:
    columns = '"speaker_role", "speaker_name", "member_name", length("body")'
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


def member_statement(code: str, name: str) -> str:
    return row(MEMBER, {'jurisdiction_code': code, 'name': name, 'member_id': member_id(code, name)}, 'insert or replace')


def misprint_statement(code: str, printed: str, name: str) -> str:
    return (f'update "{SPEECH}" set "member_name" = {literal(name)}'
            f' where {meetings_of(code)} and "member_name" = {literal(printed)}')


def meeting_statements(meeting: Meeting, speeches: list[Speech], replace: bool) -> Iterator[str]:
    if replace:
        yield f'delete from "{MEETING}" where "meeting_id" = {literal(meeting.meeting_id)}'
    yield f'delete from "{SPEECH}" where "meeting_id" = {literal(meeting.meeting_id)}'
    for s in speeches:
        yield row(SPEECH, s)
    yield row(MEETING, meeting)


def url_statement(meeting_id: str, url: str) -> str:
    return f'update "{MEETING}" set "source_url" = {literal(url)} where "meeting_id" = {literal(meeting_id)}'


def speaker_statement(s: Speech, printed: bool) -> str:
    text = f', "speaker_label" = {literal(s.speaker_label)}, "body" = {literal(s.body)}' if printed else ''
    return (f'update "{SPEECH}" set "speaker_role" = {literal(s.speaker_role)},'
            f' "speaker_name" = {literal(s.speaker_name)}, "member_name" = {literal(s.member_name)}{text}'
            f' where "meeting_id" = {literal(s.meeting_id)} and "seq" = {s.seq}')


def write(d1: D1, statements: list[str]) -> None:
    for batch in pack(iter(statements)):
        d1.batch(batch)
        time.sleep(BATCH_INTERVAL_SECONDS)
