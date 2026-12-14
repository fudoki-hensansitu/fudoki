from __future__ import annotations

import re
from datetime import date

from ingestion.minutes.common import Meeting, Member, Speech, http, reiwa_date, sha, strip_tags
from ingestion.minutes.speakers import Speakers, head_roles


def to_lines(page: str) -> list[str]:
    parts = page.split('ここから本文です')
    t = parts[1] if len(parts) > 1 else page
    t = re.split(r'<p class="add">|<script\b', t, maxsplit=1, flags=re.I)[0]
    return strip_tags(t)


def local_id(path: str) -> str:
    return path.replace('/', '_', 1)


def path_of(local_id: str) -> str:
    return local_id.replace('_', '/', 1)


class Chuo:
    code = '131024'
    base = 'https://www.kugikai.city.chuo.lg.jp'

    def __init__(self, speakers: Speakers) -> None:
        self.speakers = speakers

    def list_ids(self, from_reiwa: int) -> list[str]:
        paths: set[str] = set()
        for reiwa in range(from_reiwa, date.today().year - 2018 + 1):
            page = http(f'{self.base}/kaigiroku/index.cgi',
                        {'term': 'date', 'sel_year': str(reiwa + 30), 'sort_day': 'desc', 'searchlist': '検索'})
            for m in re.finditer(r'kaigiroku\.cgi/(r\d+/[A-Za-z0-9_-]+)\.html', page):
                if not re.search(r'mokuji|rijisya', m.group(1)):
                    paths.add(m.group(1))
        return sorted(local_id(p) for p in paths)

    def url(self, local_id: str) -> str:
        return f'{self.base}/kaigiroku.cgi/{path_of(local_id)}.html'

    def download(self, local_id: str) -> str:
        return http(self.url(local_id))

    def held_on(self, title: str, path: str) -> str:
        m = re.search(r'(20\d{2})(\d{2})(\d{2})', path)
        if m:
            return f'{m.group(1)}-{m.group(2)}-{m.group(3)}'
        return reiwa_date(title)

    def kind_of(self, path: str, title: str) -> tuple[str, str]:
        name = re.sub(r'[\d-]+$', '', path.split('/')[1])
        if name in ('teireikai', 'rinjikai'):
            return 'plenary', '本会議'
        if name == 'yosan':
            return 'budget', '予算特別委員会'
        if name == 'kessan':
            return 'settlement', '決算特別委員会'
        if name == 'gikaiunei':
            return 'steering', '議会運営委員会'
        m = re.search(r'[\s　]([^\s　(（]+委員会)', title)
        body_name = m.group(1) if m else name
        return ('special' if '特別委員会' in body_name else 'committee'), body_name

    def roster(self, page: str) -> dict[str, Member]:
        found: dict[str, Member] = {}
        for line in to_lines(page):
            m = re.match(r'^[一二三四五六七八九十]+番[\s　]+(\S+)[\s　]+(\S+?)議員$', line)
            if m:
                found[m.group(1) + m.group(2)] = Member(m.group(1), m.group(2))
        return found

    def parse(self, local_id: str, page: str, members: dict[str, Member]) -> tuple[Meeting, list[Speech]]:
        path = path_of(local_id)
        lines = to_lines(page)
        title = re.sub(r'[\s　]+', ' ', lines[0])
        kind, body_name = self.kind_of(path, title)
        first = next((i for i, line in enumerate(lines) if line.startswith('○')), -1)
        head = lines if first == -1 else lines[:first]
        agenda_start = next((i for i, line in enumerate(head) if re.match(r'^[0-9０-９]+．(議題|議事日程)', line)), -1)
        agenda = '' if agenda_start == -1 else '\n'.join(l for l in head[agenda_start + 1:] if not re.match(r'^（.*）$', l))
        attendees = [m.group(1) + m.group(2) for line in head
                     if (m := re.match(r'^(?:委員長|副委員長|委員|議長|副議長)[\s　]+(\S+)[\s　]+(\S+)$', line))]
        meeting_id = f'{self.code}:{local_id}'
        meeting = Meeting(meeting_id, self.code, title, kind, body_name, self.held_on(title, path), self.url(local_id), agenda, sha(page),
                          head_roles(head))

        speeches: list[Speech] = []
        if first != -1:
            label: str | None = None
            printed = ''
            body: list[str] = []

            def flush() -> None:
                if label is None:
                    return
                text = '\n'.join(l for l in body if not re.match(r'^（.+）$', l))
                speaker_kind, member_name = classify(label, members, attendees)
                speeches.append(Speech(meeting_id, len(speeches) + 1, label, speaker_kind, member_name, text, printed))

            for line in lines[first:]:
                if line.startswith('○'):
                    flush()
                    rest = line[1:].replace('(', '（').replace(')', '）')
                    m = re.match(r'^([^\s　（]*（[^）]*）\S*?|\S+?)(?:[\s　]+(.*))?$', rest)
                    printed = m.group(1) if m else rest
                    label = re.sub(r'[\s　]', '', printed)
                    body = [m.group(2)] if m and m.group(2) else []
                elif label is not None:
                    body.append(line)
            flush()
        return meeting, speeches


def resolve_member(members: dict[str, Member], base: str, hint: str | None, attendees: list[str]) -> str | None:
    cands = [k for k, v in members.items() if v.surname == base and (not hint or v.given.startswith(hint))]
    if len(cands) == 1:
        return cands[0]
    in_room = [k for k in cands if k in attendees]
    return in_room[0] if len(in_room) == 1 else None


def classify(label: str, members: dict[str, Member], attendees: list[str]) -> tuple[str, str | None]:
    if m := re.match(r'^(.+?)（(.+?)議員）$', label):
        return ('chair' if m.group(1).endswith('議長') else 'member'), (m.group(2) if m.group(2) in members else None)
    if re.match(r'^(.+?)（.+?(君|さん)）$', label):
        return 'official', None
    m = re.match(r'^([^（]{1,5}?)(?:（(.)）)?(前|副)?委員(長)?(?:（.*）)?$', label)
    if m and not re.search(r'教育|選挙|監査', m.group(1)):
        is_chair = bool(m.group(4)) and not m.group(3)
        return ('chair' if is_chair else 'member'), resolve_member(members, m.group(1), m.group(2), attendees)
    if m := re.match(r'^([^（]{1,5})議員$', label):
        return 'member', resolve_member(members, m.group(1), None, attendees)
    if re.search(r'(議長|副議長)$', label):
        return 'chair', None
    return ('official' if re.search(r'長|参事|所長|管理者|教育長|区長', label) else 'other'), None
