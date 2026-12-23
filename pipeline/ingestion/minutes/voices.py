from __future__ import annotations

import re
import unicodedata
import urllib.parse
from dataclasses import dataclass, field

from ingestion.minutes.common import Meeting, Unreadable, Speech, current_reiwa, http, kind_of_body, meeting_id, sha, strip_tags, to_ascii_digits
from ingestion.minutes.kensaku import classify
from ingestion.minutes.speakers import Speakers, head_roles

ENCODING = 'cp932'
KGTP_SESSIONS = ('1', '2', '3')
MARKS = '○◆◎△◇□■●▲'
MARK_KINDS = ('chair', 'member', 'official')
CLOSING = re.compile(r'^午[前後].+(散会|閉会)$')
SEAT = re.compile(r'副?(?:委員長|議長)|委員|議員')
NAMED_ROLE = re.compile(rf'{SEAT.pattern}|参考人|公述人|副区長|理事')
GLUED = re.compile(r'([^（）]*議?長（[^（）]+(?:議員|委員)）)(.+)')


def local_id_of(title: str) -> str:
    return re.sub(r'[\s/\\-]', '', unicodedata.normalize('NFKC', title))


def page_title(page: str) -> str | None:
    m = re.search(r'<TITLE>(.*?)</TITLE>', page, flags=re.I | re.S)
    return m.group(1) if m else None


@dataclass
class Voices:
    code: str
    cgi: str
    speakers: Speakers
    marks: dict[str, str]
    role_field: bool
    headings: str
    _listed: dict[str, tuple[str, str]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        for mark, kind in self.marks.items():
            if mark not in MARKS:
                raise ValueError(f'{self.code}: 知らない印: {mark}（{MARKS}）')
            if kind not in MARK_KINDS:
                raise ValueError(f'{self.code}: 知らない印の意味: {mark} {kind}（{", ".join(MARK_KINDS)}）')

    def list_page(self, year: int, kgtp: str, page: int = 1, hit: int = 0) -> str:
        query = {'ACT': '100', 'KTYP': '0,1,2,3', 'SORT': '0', 'FYY': str(year), 'FMM': '', 'FDD': '',
                 'TYY': str(year), 'TMM': '', 'TDD': '', 'KGTP': kgtp}
        if page > 1:
            query |= {'KENSAKU': '0', 'PAGE': str(page), 'HIT': str(hit), 'AHIT': '-1'}
        return http(f'{self.cgi}?{urllib.parse.urlencode(query, safe=",")}', encoding=ENCODING)

    def list_ids(self, from_reiwa: int) -> list[str]:
        for n in range(from_reiwa, current_reiwa() + 1):
            for kgtp in KGTP_SESSIONS:
                found = hit = 0
                number = 1
                while number == 1 or found < hit:
                    page = self.list_page(2018 + n, kgtp, number, hit)
                    read = 0
                    for m in re.finditer(r"winopen\('voiweb\.exe\?ACT=200&[^']*?TITL_SUBT=([^&']+)&[^']*?FINO=(\d+)&", page):
                        read += 1
                        title = urllib.parse.unquote(m.group(1), encoding=ENCODING)
                        if not title.endswith('-目次'):
                            local_id, entry = local_id_of(title), (m.group(2), title)
                            if self._listed.setdefault(local_id, entry) != entry:
                                raise ValueError(f'{self.code}: 同じ題の会議録が2つある: {title}（FINO={self._listed[local_id][0]}・{m.group(2)}）')
                    found += read
                    if m := re.search(r'(\d+)件の日程がヒット', page):
                        hit = int(m.group(1))
                    if read == 0:
                        break
                    number += 1
                if found != hit and hit:
                    raise RuntimeError(f'{self.code} {2018 + n} KGTP={kgtp}: 一覧の {hit} 件のうち {found} 件しか読めない')
        return sorted(self._listed)

    def listed(self, local_id: str) -> tuple[str, str]:
        if local_id not in self._listed:
            raise Unreadable(f'{local_id}: 一覧に無い会議録（minutes_selection の since が会議の年を含むこと）')
        return self._listed[local_id]

    def url(self, local_id: str) -> str:
        return f'{self.cgi}?ACT=200&KENSAKU=0&SORT=0&KTYP=0,1,2,3&FINO={self.listed(local_id)[0]}'

    def download(self, local_id: str) -> str:
        fino, title = self.listed(local_id)
        query = {'ACT': '203', 'KENSAKU': '0', 'SORT': '0', 'KTYP': '0,1,2,3',
                 'TITL_SUBT': title, 'FINO': fino, 'HATSUGENMODE': '1', 'HYOUJIMODE': '0', 'STYLE': '0'}
        return http(f'{self.cgi}?{urllib.parse.urlencode(query, safe=",", encoding=ENCODING)}', encoding=ENCODING)

    def roster(self, page: str) -> set[str]:
        return set()

    def parse(self, local_id: str, page: str, members: set[str]) -> tuple[Meeting, list[Speech]]:
        printed_title = page_title(page)
        if not printed_title or '－' not in printed_title:
            raise RuntimeError(f'{local_id}: 会議録の題が無い')
        if local_id_of(printed_title) != local_id:
            raise ValueError(f'{local_id}: 別の会議の会議録が返った: {printed_title}')
        name, sub = printed_title.rsplit('－', 1)
        name = re.sub(r'[\s　]+', ' ', name).strip()
        z = to_ascii_digits(name.replace('元年', '1年'))
        year = re.match(r'^令和\s*(\d+)年', z)
        md = re.match(r'^(\d+)月(\d+)日', to_ascii_digits(sub))
        if not year or not md:
            raise ValueError(f'{local_id}: 日付が読めない: {printed_title}')
        held_on = f'{2018 + int(year.group(1))}-{int(md.group(1)):02d}-{int(md.group(2)):02d}'
        body_name = re.sub(r'^令和\s*(\S+?)年\s*([０-９\d]+月(\s*[０-９\d]+日)?)?\s*', '', name).strip()
        if re.match(r'^(第\s*\S+\s*回\s*)?(定例会|臨時会)', body_name):
            body_name = '本会議'
        title = f'{name} {sub.strip()}'
        meeting = Meeting(meeting_id(self.code, local_id), self.code, title, kind_of_body(body_name), body_name,
                          held_on, self.url(local_id), '', sha(page))

        start = re.search(r'<A NAME="HUID\d+"></A>', page, flags=re.I)
        if not start:
            return meeting, []
        text = re.split(r'<FORM\b|<SCRIPT\b', page[start.start():], maxsplit=1, flags=re.I)[0]
        parts = re.split(r'<A NAME="HUID\d+"></A>', text, flags=re.I)[1:]
        attendance = ''
        head: list[str] = []
        speeches: list[Speech] = []
        for part in parts:
            lines = strip_tags(part)
            if not lines or lines[0][0] not in MARKS:
                attendance += re.sub(r'\s', '', ''.join(lines))
                if not speeches:
                    head += lines
                continue
            mark = lines[0][0]
            if mark in self.headings:
                continue
            fields = lines[0][1:].split('　')
            take = 1
            while take < len(fields) and ''.join(fields[:take]).count('（') > ''.join(fields[:take]).count('）'):
                take += 1
            named_role = not self.role_field and take == 1 and len(fields) > 1 and NAMED_ROLE.fullmatch(fields[1].strip())
            if named_role:
                take = 2
            if take == 1 and (glued := GLUED.match(fields[0])):
                fields[0:1] = [glued.group(1), glued.group(2)]
            if self.role_field and take < len(fields) and not ''.join(fields[:take]).endswith('）'):
                take += 1
            printed = '　'.join(fields[:take])
            label = re.sub(r'[\s　]', '', printed)
            rest = '　'.join(fields[take:])
            who = re.sub(r'[\s　]', '', fields[0]) if named_role and SEAT.fullmatch(named_role.group()) else label
            speaker_kind, member_name = classify(who, attendance, self.speakers.surname_only)
            group = re.fullmatch(r'(.+?)（(.+?)(委員|議員)）', label)
            if self.marks.get(mark) == 'member' and speaker_kind != 'member' and group:
                name = group.group(2)
                speaker_kind, member_name = 'member', (name if len(name) >= 2 and name in attendance else None)
            elif self.marks.get(mark) == 'official' and speaker_kind == 'chair':
                speaker_kind, member_name = 'official', None
            name_only = (len(who) >= 2 and who in attendance and member_name is None and not who.endswith('）')
                         and not re.search(r'(長|委員|議員|理事|官|監|参事|主幹|書記|者|幹)$', who))
            if mark in self.marks and (speaker_kind == 'other' or (name_only and self.marks[mark] in ('member', 'chair'))):
                speaker_kind = self.marks[mark]
                if speaker_kind in ('member', 'chair') and name_only:
                    member_name = who
            body: list[str] = []
            for line in ([rest] if rest.strip() else []) + lines[1:]:
                line = line.strip('　 ')
                if CLOSING.match(line):
                    break
                if not re.match(r'^([（〔].*[）〕]|午[前後].+(休憩|開議|再開|開会))$', line):
                    body.append(line)
            text_body = '\n'.join(body)
            speeches.append(Speech(meeting.meeting_id, len(speeches) + 1, label, speaker_kind, member_name, text_body, printed))
        meeting.head_roles = head_roles(head)
        return meeting, speeches
