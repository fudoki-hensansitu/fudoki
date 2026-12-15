from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

SELECTIONS = Path(__file__).resolve().parents[2] / 'source_selection'


@dataclass(frozen=True)
class Row:
    local_id: str
    url: str
    sha: str


def since(code: str, directory: Path = SELECTIONS) -> int:
    file = directory / f'{code}.json'
    selection = json.loads(file.read_text(encoding='utf-8')).get('minutes_selection') if file.exists() else None
    if not selection or selection['status'] != 'selected':
        raise ValueError(f'{code}: source_selection/{code}.json の minutes_selection が selected でないので取らない')
    return selection['since']


def row_url(url: str) -> str:
    parts = urlsplit(url)
    query = '&'.join(p for p in parts.query.split('&') if p and not p.startswith('Code='))
    return urlunsplit(parts._replace(query=query))


def path(code: str, directory: Path = SELECTIONS) -> Path:
    return directory / 'minutes' / f'{code}.jsonl'


def read(code: str, directory: Path = SELECTIONS) -> dict[str, Row]:
    file = path(code, directory)
    if not file.exists():
        return {}
    rows = [Row(**json.loads(line)) for line in file.read_text(encoding='utf-8').splitlines() if line]
    return {row.local_id: row for row in rows}


def write(code: str, rows: dict[str, Row], directory: Path = SELECTIONS) -> None:
    file = path(code, directory)
    file.parent.mkdir(parents=True, exist_ok=True)
    lines = [json.dumps({'local_id': r.local_id, 'url': r.url, 'sha': r.sha}, ensure_ascii=False) for _, r in sorted(rows.items())]
    file.write_text(''.join(f'{line}\n' for line in lines), encoding='utf-8')


def compare(rows: dict[str, Row], meetings: dict[str, str]) -> tuple[list[str], list[str], list[str]]:
    missing = sorted(i for i in meetings if i not in rows)
    extra = sorted(i for i in rows if i not in meetings)
    differ = sorted(i for i in rows if i in meetings and rows[i].sha != meetings[i])
    return missing, extra, differ
