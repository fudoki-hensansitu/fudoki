from __future__ import annotations

import re
from dataclasses import dataclass

from ingestion.minutes.common import Meeting, Member, Speech, current_reiwa, http, kind_of_body, reiwa_date, sha, strip_tags
from ingestion.minutes.speakers import Speakers, head_roles

ENCODING = 'cp932'
ROLE = r'(副?議長|副?委員長|副?会長|委員|議員|理事)'
HEADINGS = re.compile(r'^(議事日程|本日の会議に付した事件|会議に付した事件|出席(議員|委員|説明員|者)|欠席(議員|委員)|'
                      r'説明のため出席した者|職務のため出席した.*|議会事務局.*|署名議員|議題|付議事件|案件)$')


def reiwa_label(n: int) -> str:
    return '令和元年' if n == 1 else f'令和{n:2d}年'


@dataclass
class Kensaku:
    code: str
    tenant: str
    speakers: Speakers
    _token: str | None = None

    @property
    def base(self) -> str:
        return f'https://www.kensakusystem.jp/{self.tenant}'

    def token(self) -> str:
        if self._token is None:
            m = re.search(r'See\.exe\?Code=([a-z0-9]+)', http(f'{self.base}/', encoding=ENCODING))
            if not m:
                raise RuntimeError(f'{self.base}/ に See.exe の Code が無い')
            self._token = m.group(1)
        return self._token

    def see(self, treedepth: str) -> str:
        return http(f'{self.base}/cgi-bin3/See.exe', {'Code': self.token(), 'treedepth': treedepth}, ENCODING)

    def list_ids(self, from_reiwa: int) -> list[str]:
        ids: dict[str, None] = {}
        for n in range(from_reiwa, current_reiwa() + 1):
            year = reiwa_label(n)
            nodes = sorted(set(re.findall(rf"treedepth\.value='({re.escape(year)} [^']+ )'", self.see(year))))
            for node in nodes:
                for file_name in re.findall(r'ResultFrame\.exe\?Code=\w+&fileName=(\w+)&startPos=0', self.see(node)):
                    ids[file_name] = None
        return sorted(ids)

    def url(self, local_id: str) -> str:
        return f'{self.base}/cgi-bin3/ResultFrame.exe?Code={self.token()}&fileName={local_id}&startPos=0'

    def download(self, local_id: str) -> str:
        frame = http(self.url(local_id), encoding=ENCODING)
        m = re.search(r'SRC="(/[^"]*/r_Speakers\.exe\?[^"]+)"', frame, flags=re.I)
        if not m:
            raise RuntimeError(f'{local_id}: 発言者の一覧の frame が無い')
        speakers = http(f'https://www.kensakusystem.jp{m.group(1)}', encoding=ENCODING)
        positions = re.findall(r'name="downloadPos" value="(\d+)"', speakers)
        if not positions:
            raise RuntimeError(f'{local_id}: 発言の位置が無い')
        return http(f'{self.base}/cgi-bin3/GetPerson.exe',
                    {'Code': self.token(), 'fileName': local_id, 'downloadPos': positions}, ENCODING)

    def roster(self, page: str) -> dict[str, Member]:
        return {}

    def parse(self, local_id: str, page: str, members: dict[str, Member]) -> tuple[Meeting, list[Speech]]:
        lines = strip_tags(page)
        held = next(l for l in lines if l.startswith('開催日：'))
        title = re.sub(r'\s+', ' ', next(l for l in lines if l.startswith('会議名：')).removeprefix('会議名：')).strip()
        body_name = re.sub(r'^令和\s*(\d+|元)年\s*', '', re.sub(r'（[^）]*）$', '', title)).strip()
        if re.match(r'^第\s*\d+\s*回\s*(定例会|臨時会)', body_name):
            body_name = '本会議'
        meeting_id = f'{self.code}:{local_id}'
        meeting = Meeting(meeting_id, self.code, title, kind_of_body(body_name), body_name,
                          reiwa_date(held), self.url(local_id), '', sha(page))

        first = next((i for i, l in enumerate(lines) if l.startswith('○') and not HEADINGS.match(split_label(l)[0])), -1)
        meeting.head_roles = head_roles(lines if first == -1 else lines[:first])
        attendance = re.sub(r'\s', '', ''.join(lines if first == -1 else lines[:first]))
        speeches: list[Speech] = []
        if first == -1:
            return meeting, speeches
        label: str | None = None
        printed = ''
        body: list[str] = []

        def flush() -> None:
            if label is None:
                return
            speaker_kind, member_name = classify(label, attendance, self.speakers.surname_only)
            text = '\n'.join(l for l in body if not re.match(r'^([（〔].*[）〕]|〇.*)$', l))
            speeches.append(Speech(meeting_id, len(speeches) + 1, label, speaker_kind, member_name, text, printed))

        for line in lines[first:]:
            if line.startswith('○'):
                head, rest, raw = split_label(line)
                if HEADINGS.match(head):
                    flush()
                    label, body = None, []
                    continue
                flush()
                label, printed, body = head, raw, ([rest] if rest else [])
            elif label is not None:
                body.append(line)
        flush()
        return meeting, speeches


def split_label(line: str) -> tuple[str, str, str]:
    if m := re.match(r'^○([^（）\s　]+長（[^（）]+）)([^（）\s　].*)$', line):
        return re.sub(r'[\s　]', '', m.group(1)), m.group(2), m.group(1)
    m = re.match(r'^○(.+?(?:議長|委員長|委員|議員|長|）|君|さん|監|理事|官|者|幹))(?:[\s　]+(.*))?$', line)
    if not m:
        m = re.match(r'^○([^\s　]+)[\s　]*(.*)$', line)
    return (re.sub(r'[\s　]', '', m.group(1)), m.group(2) or '', m.group(1)) if m else (line[1:], '', line[1:])


def classify(label: str, attendance: str, surname_only: bool = False) -> tuple[str, str | None]:
    surnames: dict[str, set[str | None]] = {}
    for s, h in re.findall(r'([^│├┤┼┬┴（）〈〉、。\d]+?)(?:（(.)）)?(?:副?委員長|委員|副?議長|副?会長)', attendance):
        surnames.setdefault(s, set()).add(h or None)

    names = {n.group(0) for seg in re.split(r'副?委員長|委員|副?議長|副?会長|〃', attendance)
             if (n := re.match(r'[^\d０-９（）│├┤┼┬┴〈〉、。・]+', seg))}

    def known(name: str) -> str | None:
        if surname_only:
            surname, hint = (m.group(1), m.group(2)) if (m := re.fullmatch(r'(.+?)（(.+?)）', name)) else (name, None)
            fuller = {n for n in names if len(n) > len(surname) and n.startswith(surname)
                      and (hint is None or hint in n[len(surname):])}
            if name not in names and (hint or fuller):
                return fuller.pop() if len(fuller) == 1 else None
        if len(name) < 2:
            return None
        if name in attendance and len(name) >= 3:
            return name
        return name if any(len(s) < len(name) and name.startswith(s) and (None in hints or name[len(s)] in hints)
                           for s, hints in surnames.items()) else None

    if m := re.fullmatch(r'（(.+)）', label):
        label = m.group(1)
    if label == '議長':
        return 'chair', None
    if m := (re.match(r'^(.+?)（(.+?)議員）$', label)
             or re.match(r'^(.*?(?:番|議長))（(.+?)(?:副?委員長|委員)?）$', label)):
        return ('chair' if m.group(1).endswith('議長') else 'member'), known(m.group(2))
    label = re.sub(r'小委員長$', '小委員会委員長', label)
    m = re.match(rf'^(.+?)(年長|前|臨時|委員外)?{ROLE}$', label)
    if m and not re.search(r'監査|教育|選挙|農業', m.group(1)):
        head = re.sub(r'(第[\d０-９]+)?副?分科$', '', m.group(1))
        other_body = bool(re.search(r'委員会|分科会', head))
        kind = 'chair' if m.group(3) in ('議長', '副議長', '委員長', '会長') and not m.group(2) and not other_body else 'member'
        if m.group(3) == '理事' and not known(head):
            variants = str.maketrans('齋齊斎', '斉斉斉')
            same = len(head) >= 3 and head.translate(variants) in attendance.translate(variants)
            return ('member' if same else 'official'), None
        if other_body:
            return kind, next((head[:n] for n in range(len(head), 1, -1) if head[:n] in attendance), None)
        return kind, known(head)
    return ('official' if re.search(r'長|参事|管理者|監|理事|課|官|主幹|委員|書記', label) else 'other'), None
