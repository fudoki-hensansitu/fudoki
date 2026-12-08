from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass

from ingestion.project.link_projects import normalize

KINDS = ('initial', 'settlement')
ACCOUNT_ALIASES = {'国保': '国民健康保険'}
DIVISION_SEPARATOR = re.compile(r'[・、,，/／\s]+')


@dataclass(frozen=True)
class Sheet:
    sheet_id: str
    jurisdiction_code: str
    fiscal_year: int
    name: str
    account: str | None
    kan: str | None
    kou: str | None
    moku: str | None
    jigyo: str | None
    kan_code: str | None
    kou_code: str | None
    moku_code: str | None
    divisions: tuple[str, ...]


@dataclass(frozen=True)
class Subject:
    subject_id: str
    jurisdiction_code: str
    fiscal_year: int
    document_kind: str
    account_name: str
    account_kind: str
    kan_code: str | None
    kou_code: str | None
    moku_code: str | None
    kan_name: str | None
    kou_name: str | None
    moku_name: str | None


@dataclass(frozen=True)
class Line:
    detail_id: str
    parent_detail_id: str | None
    subject_id: str
    jurisdiction_code: str
    fiscal_year: int
    account_name: str
    account_kind: str
    name: str
    department: str | None
    project_id: str


SHEET_COLUMNS = ('sheet_id, jurisdiction_code, fiscal_year, name, account_name, kan, kou, moku, jigyo, '
                 'kan_code, kou_code, moku_code, division, department')
LINE_COLUMNS = ('detail_id, parent_detail_id, subject_id, jurisdiction_code, fiscal_year, account_name, account_kind, '
                'name, department, project_id')


def sheets_of(rows: list[tuple]) -> list[Sheet]:
    return [Sheet(*r[:12], divisions=divisions(r[12], r[13])) for r in rows]


def divisions(*texts: str | None) -> tuple[str, ...]:
    out: list[str] = []
    for text in texts:
        for piece in DIVISION_SEPARATOR.split(unicodedata.normalize('NFKC', text or '')):
            if piece and piece not in out:
                out.append(piece)
    return tuple(out)


def number(code: str | None) -> int | None:
    text = unicodedata.normalize('NFKC', code or '').strip()
    return int(text) if text.isdigit() else None


def same_account(sheet_account: str | None, account_name: str, account_kind: str) -> bool:
    if not sheet_account:
        return True
    text = unicodedata.normalize('NFKC', sheet_account).strip()
    for short, word in ACCOUNT_ALIASES.items():
        if text.startswith(short):
            text = word + text[len(short):]
    return account_kind in text or account_name.startswith(text) or text.startswith(account_name)


def subject_matches(sheet: Sheet, subject: Subject) -> str | None:
    if not same_account(sheet.account, subject.account_name, subject.account_kind):
        return None
    codes = (number(sheet.kan_code), number(sheet.kou_code), number(sheet.moku_code))
    if all(c is not None for c in codes):
        return 'code' if codes == (number(subject.kan_code), number(subject.kou_code), number(subject.moku_code)) else None
    names = (sheet.kan, sheet.kou, sheet.moku)
    if all(names) and names == (subject.kan_name, subject.kou_name, subject.moku_name):
        return 'subject_name'
    return None


def link_subjects(sheets: list[Sheet], subjects: list[Subject]) -> dict[str, dict[str, tuple[str, str]]]:
    by_year: dict[tuple, list[Subject]] = defaultdict(list)
    for s in subjects:
        by_year[s.jurisdiction_code, s.fiscal_year, s.document_kind].append(s)
    out: dict[str, dict[str, tuple[str, str]]] = {}
    for sheet in sheets:
        for kind in KINDS:
            hits = [(s.subject_id, m) for s in by_year[sheet.jurisdiction_code, sheet.fiscal_year, kind]
                    if (m := subject_matches(sheet, s))]
            if len(hits) == 1:
                out.setdefault(sheet.sheet_id, {})[kind] = hits[0]
    return out


def department_matches(line: Line, sheet: Sheet) -> bool:
    if not line.department:
        return False
    for d in divisions(line.department):
        if any(piece.endswith(d) or d.endswith(piece) for piece in sheet.divisions):
            return True
    return False


def topmost(lines: list[Line], by_id: dict[str, Line]) -> list[Line]:
    ids = {line.detail_id for line in lines}

    def has_matched_ancestor(line: Line) -> bool:
        parent = line.parent_detail_id
        while parent is not None:
            if parent in ids:
                return True
            parent = by_id[parent].parent_detail_id if parent in by_id else None
        return False

    return [line for line in lines if not has_matched_ancestor(line)]


def narrow_by_department(lines: list[Line], sheet: Sheet) -> list[Line]:
    matched = [line for line in lines if department_matches(line, sheet)]
    return matched or lines


def link_projects(sheets: list[Sheet], subjects: dict[str, dict[str, tuple[str, str]]], lines: list[Line],
                  overrides: dict[str, list[str | None]]) -> list[tuple[str, str, str]]:
    by_id = {line.detail_id: line for line in lines}
    under: dict[str, list[Line]] = defaultdict(list)
    children: dict[str, list[Line]] = defaultdict(list)
    by_name: dict[tuple, list[Line]] = defaultdict(list)
    for line in lines:
        under[line.subject_id].append(line)
        if line.parent_detail_id:
            children[line.parent_detail_id].append(line)
        by_name[line.jurisdiction_code, line.fiscal_year, normalize(line.name)].append(line)

    def descendants(roots: list[Line]) -> list[Line]:
        out, stack = [], list(roots)
        while stack:
            for child in children[stack.pop().detail_id]:
                out.append(child)
                stack.append(child)
        return out

    out: list[tuple[str, str, str]] = []
    for sheet in sheets:
        name = normalize(sheet.name)
        if sheet.sheet_id in overrides:
            found = [by_id[d] for d in overrides[sheet.sheet_id] if d and d in by_id]
            method = 'seed'
        elif (decided := subjects.get(sheet.sheet_id)):
            method = next(iter(decided.values()))[1]
            scope = [line for subject_id, _ in decided.values() for line in under[subject_id]]
            if sheet.jigyo:
                anchors = [line for line in scope if normalize(line.name) == normalize(sheet.jigyo)]
                found = [line for line in descendants(anchors) if normalize(line.name) == name] or anchors
            else:
                found = [line for line in scope if normalize(line.name) == name]
            found = topmost(narrow_by_department(found, sheet), by_id)
        else:
            method = 'name'
            scope = [line for line in by_name[sheet.jurisdiction_code, sheet.fiscal_year, name]
                     if same_account(sheet.account, line.account_name, line.account_kind)]
            found = topmost(narrow_by_department(scope, sheet), by_id)
            if len({line.project_id for line in found}) != 1:
                found = []
        for project_id in sorted({line.project_id for line in found}):
            out.append((sheet.sheet_id, project_id, method))
    return out
