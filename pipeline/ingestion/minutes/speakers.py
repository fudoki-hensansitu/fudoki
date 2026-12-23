from __future__ import annotations

import itertools
import re
from dataclasses import dataclass, field
from typing import Callable, Iterable

RULES = ('role_paren_name', 'name_space_role', 'name_role', 'role_only')

ROLE_NOTE = re.compile(r'(参事|兼務|心得|事務取扱|取扱|代理|担当|事務代理)$')
ROLE_TAIL = re.compile(r'(長|参事|監|官|理事|主幹|幹事|書記|委員)$')
ROLE_END = re.compile(r'(長|参事|主事|監|官|理事|主幹|幹事|書記|委員|管理者|代理者|参考人|公述人|担当課)$')
SEAT = re.compile(r'議長|委員長|会長|座長|委員|議員|理事|[\d〇一二三四五六七八九十]番')
HONORIFIC = re.compile(r'(君|さん|議員)$')
NOT_NAME = re.compile(r'議会|委員|監査|事務|福祉|総務|教育')
MAX_NAME = 10


@dataclass(frozen=True)
class Speakers:
    plenary: tuple[str, ...]
    committee: tuple[str, ...]
    roles: tuple[str, ...] = ()
    head: bool = True
    surname_only: bool = False
    misprints: dict[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        for rule in (*self.plenary, *self.committee):
            if rule not in RULES:
                raise ValueError(f'知らない話し手のルール: {rule}（{", ".join(RULES)}）')

    def rules_for(self, meeting_kind: str) -> tuple[str, ...]:
        return self.plenary if meeting_kind == 'plenary' else self.committee


class UnmatchedSpeakers(Exception):
    pass


def squeeze(text: str) -> str:
    return re.sub(r'[\s　]', '', text)


def unwrap(label: str) -> str:
    if m := re.fullmatch(r'（([^（）]+)）(（[^（）]+）)', label):
        return m.group(1) + m.group(2)
    m = re.fullmatch(r'（([^（）]+)）', label)
    return m.group(1) if m else label


def role_paren_name(label: str, printed: str, roles: frozenset[str]) -> tuple[str, str | None] | None:
    m = re.fullmatch(r'(.+)（([^（）]+)）', unwrap(label))
    if not m:
        return None
    name = HONORIFIC.sub('', m.group(2))
    if not name or ROLE_NOTE.search(name):
        return None
    return m.group(1), name


def name_space_role(label: str, printed: str, roles: frozenset[str]) -> tuple[str, str | None] | None:
    m = re.fullmatch(r'([^\s　]+)[\s　]+(.+)', printed.strip())
    if not m:
        return None
    return squeeze(m.group(2)), m.group(1)


def name_role(label: str, printed: str, roles: frozenset[str]) -> tuple[str, str | None] | None:
    text = unwrap(label)
    m = re.fullmatch(r'(.+?)((?:（[^（）]+）)*)', text)
    head, note = (m.group(1), m.group(2)) if m else (text, '')
    noted = all(ROLE_NOTE.search(n) for n in re.findall(r'（([^（）]+)）', note))
    for n in range(1, min(MAX_NAME, len(head) - 2) + 1):
        role = head[n:]
        if note and role + note in roles or noted and role in roles:
            return None if NOT_NAME.search(head[:n]) else (role + note, head[:n])
    return None


def role_only(label: str, printed: str, roles: frozenset[str]) -> tuple[str, str | None] | None:
    role = unwrap(label)
    if m := re.fullmatch(r'(.+)副区長', role):
        return '副区長', m.group(1)
    return (role, None) if ROLE_END.search(re.sub(r'(（[^（）]*）|［[^［］]*］)+$', '', role)) else None


SPLITTERS: dict[str, Callable[[str, str, frozenset[str]], tuple[str, str | None] | None]] = {
    'role_paren_name': role_paren_name,
    'name_space_role': name_space_role,
    'name_role': name_role,
    'role_only': role_only,
}
BOUNDED = ('role_paren_name', 'name_space_role', 'role_only')


def split(label: str, printed: str, rules: Iterable[str], roles: frozenset[str]) -> tuple[str, str, str | None] | None:
    for rule in rules:
        if found := SPLITTERS[rule](label, printed, roles):
            return rule, found[0], found[1]
    return None


def head_roles(lines: Iterable[str]) -> set[str]:
    found: set[str] = set()
    for line in lines:
        tokens = re.sub(r'[│├┤┼┬┴┌┐└┘─━┃]', ' ', line).split()
        for token, after in zip(tokens, tokens[1:]):
            token = token.strip('．.、，,')
            if (2 <= len(token) <= 20 and ROLE_TAIL.search(token) and not HONORIFIC.search(token)
                    and not re.search(r'[\d０-９（）()]', token)):
                found.add(token)
    return found


def role_vocabulary(declared: Iterable[str], known: Iterable[str], bounded: Iterable[str], head: Iterable[str]) -> frozenset[str]:
    return frozenset(r for r in (*declared, *known, *bounded, *head) if len(r) >= 2)


def assign(speakers: Speakers, meetings: list[tuple[str, set[str], list]], known: Iterable[str]) -> list:
    bounded: set[str] = set()
    head: set[str] = set()
    for kind, roles, speeches in meetings:
        head |= roles if speakers.head else set()
        rules = list(itertools.takewhile(lambda r: r in BOUNDED, speakers.rules_for(kind)))
        for s in speeches:
            if s.speaker_kind == 'official' and (found := split(s.speaker_label, s.printed, rules, frozenset())):
                bounded.add(found[1])
    vocabulary = role_vocabulary(speakers.roles, known, bounded, head)
    certain = {*speakers.roles, *known, *bounded}
    unmatched = []
    for kind, _, speeches in meetings:
        for s in speeches:
            s.speaker_role = s.speaker_name = None
            if s.speaker_kind != 'official':
                if s.speaker_kind in ('chair', 'member') and not SEAT.search(s.speaker_label):
                    unmatched.append(s)
                continue
            if 'name_role' in speakers.rules_for(kind) and unwrap(s.speaker_label) in certain:
                s.speaker_role = unwrap(s.speaker_label)
            elif found := split(s.speaker_label, s.printed, speakers.rules_for(kind), vocabulary):
                s.speaker_role, s.speaker_name = found[1], found[2]
            else:
                unmatched.append(s)
    return unmatched
