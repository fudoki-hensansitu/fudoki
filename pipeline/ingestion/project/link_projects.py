from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field
from functools import cache

DEPARTMENT_BRACKET = re.compile(r'\[[^\[\]0-9]*(?:課|部|局|室|所|係|センター|委員会|館)\]\s*$')
TRAILING_PAREN = re.compile(r'\(([^()0-9]*)\)\s*$')
PAREN_SEPARATOR = re.compile(r'[、・,]')
PAREN_PART = re.compile(r'(?:課|部|局|室|所|係|担当|センター|委員会|館)(?:〔[^〔〕]+〕)?$')
PAREN_CORE = re.compile(r'(?:課|部|局|担当)(?:〔[^〔〕]+〕)?$')
PAREN_PLACE = re.compile(r'(?:東|西|南|北|上)部$')
KEY = ('jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name', 'kan_name', 'kou_name', 'moku_name', 'path')


COUNT = re.compile(r'(?<![第0-9,.])(?:延べ?|約|定員)?[0-9][0-9,.]*(?:か所|箇所|ヶ所|カ所|世帯|施設|団体|園|人|件|校|名|回|台|戸|床|室|館|個|点|冊|枚|日|か月|ヶ月|月|年|千円|万円|円|kW|t|%)')


TRAILING_NUMBERS = re.compile(r'(?<![第0-9,.])[0-9][0-9,.×=\s]*$')


def without_department_paren(text: str) -> str:
    found = TRAILING_PAREN.search(text)
    parts = PAREN_SEPARATOR.split(found.group(1)) if found and found.group(1) else []
    if parts and all(len(p) >= 3 and PAREN_PART.search(p) and not PAREN_PLACE.search(p) for p in parts) \
            and any(PAREN_CORE.search(p) for p in parts):
        return text[:found.start()] if text[:found.start()].strip() else text
    return text


@cache
def normalize(name: str) -> str:
    printed = unicodedata.normalize('NFKC', name)
    text = DEPARTMENT_BRACKET.sub('', re.sub(r'【.*$', '', printed))
    if text == printed:
        text = without_department_paren(text)
    return re.sub(r'\s', '', re.sub(r'\(うち[^)]*\)', '', text))


@dataclass
class Line:
    detail_id: str
    parent_detail_id: str | None
    key: tuple
    name: str
    print_order: int = 0

    @property
    def scope(self) -> tuple:
        return self.key[3:7]


@dataclass
class Year:
    initial: Line | None = None
    settlement: Line | None = None
    parent: Year | None = None
    previous: Year | None = None
    project_id: str | None = None
    method: str = 'new'
    children: list[Year] = field(default_factory=list)

    @property
    def line(self) -> Line:
        return self.initial or self.settlement

    @property
    def lines(self) -> list[Line]:
        return [x for x in (self.initial, self.settlement) if x]


def group_lines(rows) -> dict[str, dict[int, dict[str, list[Line]]]]:
    out: dict = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    for detail_id, parent, *key, name, print_order in rows:
        line = Line(detail_id, parent, tuple(key), name, print_order)
        out[key[0]][key[1]][key[2]].append(line)
    return out


def name_paths(lines: list[Line]) -> dict[str, tuple]:
    by_id = {x.detail_id: x for x in lines}
    memo: dict[str, tuple] = {}

    def path(x: Line) -> tuple:
        if x.detail_id not in memo:
            parent = by_id.get(x.parent_detail_id) if x.parent_detail_id else None
            memo[x.detail_id] = (path(parent) if parent else ()) + (normalize(x.name),)
        return memo[x.detail_id]

    return {x.detail_id: path(x) for x in lines}


def pair_in_order(budget: list[Line], settled: list[Line]) -> list[Year]:
    pairs = zip(sorted(budget, key=lambda x: x.print_order), sorted(settled, key=lambda x: x.print_order))
    return [Year(initial=b, settlement=s) for b, s in pairs]


@cache
def loose(name: str) -> str:
    return TRAILING_NUMBERS.sub('', COUNT.sub('', name))


def build_years(docs: dict[str, list[Line]]) -> list[Year]:
    initial, settlement = docs.get('initial', []), docs.get('settlement', [])
    paths = name_paths(initial) | name_paths(settlement)
    groups: dict[tuple, tuple[list[Line], list[Line]]] = defaultdict(lambda: ([], []))
    for x in initial:
        groups[(x.scope, paths[x.detail_id])][0].append(x)
    for x in settlement:
        groups[(x.scope, paths[x.detail_id])][1].append(x)
    years: list[Year] = []
    rest: list[Line] = []
    for budget, settled in groups.values():
        if len(budget) == len(settled):
            years += pair_in_order(budget, settled)
        else:
            rest += budget + settled
    owner = {x.detail_id: y for y in years for x in y.lines}
    for depth in sorted({len(paths[x.detail_id]) for x in rest}):
        loose_groups: dict[tuple, tuple[list[Line], list[Line]]] = defaultdict(lambda: ([], []))
        for x in rest:
            if len(paths[x.detail_id]) == depth:
                parent = owner.get(x.parent_detail_id) if x.parent_detail_id else None
                key = (x.scope, id(parent) if parent else None, loose(paths[x.detail_id][-1]))
                loose_groups[key][0 if x.key[2] == 'initial' else 1].append(x)
        for budget, settled in loose_groups.values():
            made = pair_in_order(budget, settled) if len(budget) == len(settled) else [Year(initial=b) for b in budget] + [Year(settlement=s) for s in settled]
            years += made
            owner |= {x.detail_id: y for y in made for x in y.lines}
    for y in years:
        parent = y.line.parent_detail_id
        if parent:
            y.parent = owner[parent]
            y.parent.children.append(y)
    return years


def unique_pairs(current: list[Year], previous: list[Year], key) -> list[tuple[Year, Year]]:
    a: dict = defaultdict(list)
    b: dict = defaultdict(list)
    for y in current:
        a[key(y)].append(y)
    for y in previous:
        b[key(y)].append(y)
    return [(a[k][0], b[k][0]) for k in a if len(a[k]) == 1 and len(b.get(k, [])) == 1]


def without_counts(name: str) -> str:
    return loose(normalize(name))


def pair(current: list[Year], previous: list[Year], key) -> list[Year]:
    linked = []
    for name in (normalize, without_counts):
        used = {id(y.previous) for y in current if y.previous}
        rest, candidates = [y for y in current if not y.previous], [p for p in previous if id(p) not in used]
        for y, p in unique_pairs(rest, candidates, lambda y: key(y, name(y.line.name))):
            y.previous = p
            linked.append(y)
    return linked


def link_previous(current: list[Year], previous: list[Year]) -> None:
    roots = [y for y in current if y.parent is None]
    queue = pair(roots, [y for y in previous if y.parent is None], lambda y, name: (y.line.scope, name))
    while queue:
        parent = queue.pop()
        queue += pair(parent.children, parent.previous.children, lambda y, name: name)


def project_id(line: Line, *salt: object) -> str:
    jurisdiction_code, _, _, *scope, path = line.key
    names = [normalize(name) for name in json.loads(path)]
    key = ['project', jurisdiction_code, *map(str, scope), names, *map(str, salt)]
    return hashlib.sha256(json.dumps(key, ensure_ascii=False).encode()).hexdigest()


def assign(years_by_year: dict[int, list[Year]]) -> None:
    taken: set[str] = set()
    for fiscal_year in sorted(years_by_year):
        used: set[str] = set()
        for y in sorted(years_by_year[fiscal_year], key=lambda y: (y.initial is None, y.line.print_order, y.line.detail_id)):
            if y.previous and y.previous.project_id and y.previous.project_id not in used:
                y.project_id, y.method = y.previous.project_id, 'continued'
            else:
                candidate, n = project_id(y.line), 0
                while candidate in taken:
                    n += 1
                    candidate = project_id(y.line, fiscal_year, *([n] if n > 1 else []))
                y.project_id, y.method = candidate, 'new'
            used.add(y.project_id)
            taken.add(y.project_id)


def link(rows) -> list[tuple[str, str, str]]:
    out = []
    for by_year in group_lines(rows).values():
        years_by_year = {fy: build_years(docs) for fy, docs in by_year.items()}
        for fy in sorted(years_by_year):
            if fy - 1 in years_by_year:
                link_previous(years_by_year[fy], years_by_year[fy - 1])
        assign(years_by_year)
        out += [(x.detail_id, y.project_id, y.method) for years in years_by_year.values() for y in years for x in y.lines]
    return out
