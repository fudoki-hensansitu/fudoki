from __future__ import annotations

import itertools
import re
from dataclasses import dataclass
from typing import Callable, Iterable

RULES = ('role_paren_name', 'name_space_role', 'name_role', 'role_only')

ROLE_NOTE = re.compile(r'(参事|兼務|心得|事務取扱|取扱|代理|担当|事務代理)$')
ROLE_TAIL = re.compile(r'(長|参事|監|官|理事|主幹|幹事|書記|委員)$')
HONORIFIC = re.compile(r'(君|さん|議員)$')
MAX_NAME = 10


@dataclass(frozen=True)
class Speakers:
    plenary: tuple[str, ...]
    committee: tuple[str, ...]
    roles: tuple[str, ...] = ()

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
    if note and not all(ROLE_NOTE.search(n) for n in re.findall(r'（([^（）]+)）', note)):
        return None
    for n in range(1, min(MAX_NAME, len(head) - 2) + 1):
        role = head[n:]
        if note and role + note in roles or role in roles:
            return role + note, head[:n]
    return None


def role_only(label: str, printed: str, roles: frozenset[str]) -> tuple[str, str | None] | None:
    return unwrap(label), None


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
        head |= roles
        rules = list(itertools.takewhile(lambda r: r in BOUNDED, speakers.rules_for(kind)))
        for s in speeches:
            if s.speaker_kind == 'official' and (found := split(s.speaker_label, s.printed, rules, frozenset())):
                bounded.add(found[1])
    vocabulary = role_vocabulary(speakers.roles, known, bounded, head)
    unmatched = []
    for kind, _, speeches in meetings:
        for s in speeches:
            s.speaker_role = s.speaker_name = None
            if s.speaker_kind != 'official':
                continue
            if found := split(s.speaker_label, s.printed, speakers.rules_for(kind), vocabulary):
                s.speaker_role, s.speaker_name = found[1], found[2]
            else:
                unmatched.append(s)
    return unmatched
