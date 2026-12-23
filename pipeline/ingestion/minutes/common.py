from __future__ import annotations

import hashlib
from http.client import IncompleteRead
import html as html_lib
import re
import ssl
import time
import urllib.parse
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from datetime import date

import certifi

FETCH_INTERVAL_SECONDS = 3.0
USER_AGENT = 'fudoki-assembly-ingest'
RETRIES = 4
SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())
MEMBER_NAMESPACE = uuid.uuid5(uuid.NAMESPACE_URL, 'https://fudoki.dev/assemblyMembers')
MEETING_NAMESPACE = uuid.uuid5(uuid.NAMESPACE_URL, 'https://fudoki.dev/assemblyMeetings')


class Unreadable(Exception):
    pass


@dataclass
class Meeting:
    meeting_id: str
    jurisdiction_code: str
    title: str
    kind: str
    body_name: str
    held_on: str
    source_url: str
    agenda: str
    content_hash: str
    head_roles: set[str] = field(default_factory=set, compare=False)

    COLUMNS = ('meeting_id', 'jurisdiction_code', 'title', 'kind', 'body_name', 'held_on', 'source_url', 'agenda', 'content_hash')


@dataclass
class Speech:
    meeting_id: str
    seq: int
    speaker_label: str
    speaker_kind: str
    member_name: str | None
    body: str
    printed: str = ''
    speaker_role: str | None = None
    speaker_name: str | None = None

    COLUMNS = ('meeting_id', 'seq', 'speaker_label', 'speaker_kind', 'member_name', 'body', 'speaker_role', 'speaker_name')


@dataclass(frozen=True)
class Stored:
    held_on: str
    source_url: str
    content_hash: str


@dataclass
class State:
    meetings: dict[str, Stored] = field(default_factory=dict)
    members: set[str] = field(default_factory=set)
    roles: set[str] = field(default_factory=set)
    unlisted: list[tuple[str, str]] = field(default_factory=list)


def member_id(code: str, name: str) -> str:
    return str(uuid.uuid5(MEMBER_NAMESPACE, f'{code}:{name}'))


def meeting_id(code: str, local_id: str) -> str:
    return str(uuid.uuid5(MEETING_NAMESPACE, f'{code}:{local_id}'))


def sha(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def http(url: str, data: dict | None = None, encoding: str = 'utf-8') -> str:
    return http_bytes(url, data, encoding).decode(encoding)


def http_bytes(url: str, data: dict | None = None, encoding: str = 'utf-8') -> bytes:
    body = urllib.parse.urlencode(data, doseq=True, encoding=encoding).encode('ascii') if data else None
    request = urllib.request.Request(url, data=body, headers={'User-Agent': USER_AGENT})
    for attempt in range(1, RETRIES + 1):
        try:
            with urllib.request.urlopen(request, timeout=60, context=SSL_CONTEXT) as response:
                raw = response.read()
            break
        except urllib.error.HTTPError as error:
            if error.code < 500 or attempt == RETRIES:
                raise
            print(f'  取得に失敗（{attempt} 回目、{error}）。{attempt * 10} 秒後に取り直す', flush=True)
            time.sleep(attempt * 10)
        except (urllib.error.URLError, IncompleteRead, ConnectionError, TimeoutError) as error:
            if attempt == RETRIES:
                raise
            print(f'  取得に失敗（{attempt} 回目、{error}）。{attempt * 10} 秒後に取り直す', flush=True)
            time.sleep(attempt * 10)
    time.sleep(FETCH_INTERVAL_SECONDS)
    return raw


def strip_tags(t: str) -> list[str]:
    t = re.sub(r'<br\s*/?>', '\n', t, flags=re.I)
    t = re.sub(r'</(p|div|li|h\d|tr)>', '\n', t, flags=re.I)
    prev = None
    while prev != t:
        prev, t = t, re.sub(r'<[^>]*>', '', t)
    t = html_lib.unescape(t).replace('\xa0', ' ')
    return [line.strip() for line in t.split('\n') if line.strip()]


def to_ascii_digits(text: str) -> str:
    return text.translate(str.maketrans('０１２３４５６７８９', '0123456789'))


def reiwa(year: int) -> int:
    return year - 2018


def current_reiwa() -> int:
    return reiwa(date.today().year)


def reiwa_date(text: str) -> str:
    z = to_ascii_digits(text).replace('元年', '1年')
    y = re.search(r'令和\s*(\d+)年', z)
    md = re.search(r'(\d+)月\s*(\d+)日', z)
    if not y or not md:
        raise ValueError(f'日付が読めない: {text}')
    return f'{2018 + int(y.group(1))}-{int(md.group(1)):02d}-{int(md.group(2)):02d}'


def kind_of_body(body_name: str) -> str:
    if body_name == '本会議':
        return 'plenary'
    if body_name.startswith('予算'):
        return 'budget'
    if body_name.startswith('決算'):
        return 'settlement'
    if body_name.startswith('議会運営'):
        return 'steering'
    return 'special' if '特別委員会' in body_name else 'committee'
