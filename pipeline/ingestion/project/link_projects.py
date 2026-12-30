from __future__ import annotations

import json
import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field
from functools import cache
from itertools import product
from operator import attrgetter

from shared.ids import content_id

DEPARTMENT_BRACKET = re.compile(r'\[[^\[\]0-9]*(?:課|部|局|室|所|係|センター|委員会|館)\]\s*$')
TRAILING_PAREN = re.compile(r'\(([^()0-9]*)\)\s*$')
PAREN_SEPARATOR = re.compile(r'[、・,]')
PAREN_PART = re.compile(r'(?:課|部|局|室|所|係|担当|センター|委員会|館)(?:〔[^〔〕]+〕)?$')
PAREN_CORE = re.compile(r'(?:課|部|局|担当)(?:〔[^〔〕]+〕)?$')
PAREN_PLACE = re.compile(r'(?:東|西|南|北|上)部$')
KEY = ('jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name', 'kan_name', 'kou_name', 'moku_name', 'path')


COUNT = re.compile(r'(?<![第0-9,.])(?:延べ?|約|定員)?[0-9][0-9,.]*(?:か所|箇所|ヶ所|カ所|世帯|施設|団体|園|人|件|校|名|回|台|戸|床|室|館|個|点|冊|枚|日|か月|ヶ月|月|年|千円|万円|円|kW|t|%)')


STAFF_WORD = r'(?:特別職給?|一般職給?|再任用(?:職等?)?|議員)'
STAFF_COUNTS = re.compile(r'(?:' + STAFF_WORD + r'[0-9][0-9,.]*人(?:\([0-9][0-9,.]*人\))?)+(?:' + STAFF_WORD + r')?(?=$|\[[^\[\]]*\]$)')
STAFF_WORD_RE = re.compile(STAFF_WORD)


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
    department: str = ''
    names: tuple = ()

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
    for detail_id, parent, *key, name, print_order, department in rows:
        line = Line(detail_id, parent, tuple(key), name, print_order, department)
        out[key[0]][key[1]][key[2]].append(line)
    return out


def name_lines(lines: list[Line]) -> None:
    by_id = {x.detail_id: x for x in lines}

    def names(x: Line) -> tuple:
        if not x.names:
            parent = by_id.get(x.parent_detail_id) if x.parent_detail_id else None
            x.names = (names(parent) if parent else ()) + (normalize(x.name),)
        return x.names

    for x in lines:
        names(x)


def pair_in_order(budget: list[Line], settled: list[Line]) -> list[Year]:
    pairs = zip(sorted(budget, key=lambda x: x.print_order), sorted(settled, key=lambda x: x.print_order))
    return [Year(initial=b, settlement=s) for b, s in pairs]


@cache
def loose(name: str) -> str:
    return TRAILING_NUMBERS.sub('', COUNT.sub('', name))


def scopes_with_moku(initial: list[Line], settlement: list[Line]) -> dict[str, tuple]:
    groups: dict[tuple, tuple[list[Line], list[Line]]] = defaultdict(lambda: ([], []))
    for side, lines in enumerate((initial, settlement)):
        for x in lines:
            groups[(x.scope[:3], x.names)][side].append(x)
    scopes = {x.detail_id: x.scope for x in initial + settlement}
    for budget, settled in groups.values():
        if len(budget) == len(settled) == 1 and '' in (budget[0].scope[3], settled[0].scope[3]):
            scopes[settled[0].detail_id] = budget[0].scope
    return scopes


def build_years(docs: dict[str, list[Line]]) -> list[Year]:
    initial, settlement = docs.get('initial', []), docs.get('settlement', [])
    name_lines(initial)
    name_lines(settlement)
    scopes = scopes_with_moku(initial, settlement)
    groups: dict[tuple, tuple[list[Line], list[Line]]] = defaultdict(lambda: ([], []))
    for x in initial:
        groups[(scopes[x.detail_id], x.names)][0].append(x)
    for x in settlement:
        groups[(scopes[x.detail_id], x.names)][1].append(x)
    years: list[Year] = []
    rest: list[Line] = []
    for budget, settled in groups.values():
        if len(budget) == len(settled):
            years += pair_in_order(budget, settled)
        else:
            rest += budget + settled
    owner = {x.detail_id: y for y in years for x in y.lines}
    for depth in sorted({len(x.names) for x in rest}):
        loose_groups: dict[tuple, tuple[list[Line], list[Line]]] = defaultdict(lambda: ([], []))
        for x in rest:
            if len(x.names) == depth:
                parent = owner.get(x.parent_detail_id) if x.parent_detail_id else None
                key = (id(parent) if parent else x.scope, loose(x.names[-1]))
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


def printed(name: str) -> str:
    return re.sub(r'\s', '', unicodedata.normalize('NFKC', name))


def normalized(line: Line) -> str:
    return normalize(line.name)


def counted_out(line: Line) -> str:
    return without_counts(line.name)


def department_of(line: Line) -> str:
    department = line.department
    if not department:
        found = TRAILING_PAREN.search(line.name)
        if found:
            parts = PAREN_SEPARATOR.split(found.group(1)) if found.group(1) else []
            if parts and all(len(p) >= 3 and PAREN_PART.search(p) and not PAREN_PLACE.search(p) for p in parts):
                department = found.group(1)
    return department or ''


def with_department(line: Line) -> str:
    base = normalize(line.name)
    department = department_of(line)
    if not department:
        return base
    if base.endswith('(' + department + ')'):
        return base
    return base + '(' + department + ')'


def printed_name(line: Line) -> str:
    return printed(line.name)


PASSES = (*product(('line', 'initial', 'settlement'), (normalized, counted_out)), ('line', printed_name),
          *product(('line', 'initial', 'settlement'), (with_department,)))


def pair(current: list[Year], previous: list[Year], key) -> list[Year]:
    linked = []
    for kind, name in PASSES:
        line = attrgetter(kind)
        used = {id(y.previous) for y in current if y.previous}
        rest = [y for y in current if line(y) and not y.previous]
        candidates = [p for p in previous if line(p) and id(p) not in used]
        for y, p in unique_pairs(rest, candidates, lambda y: key(line(y), name(line(y)))):
            y.previous = p
            linked.append(y)
    return linked


def link_children(linked: list[Year]) -> None:
    queue = list(linked)
    while queue:
        parent = queue.pop()
        queue += pair(parent.children, parent.previous.children, lambda x, name: name)


def staff_out_printed(line: Line) -> tuple[str, str]:
    name = printed(line.name)
    stripped = STAFF_COUNTS.sub('', name)
    if not stripped:
        match = STAFF_COUNTS.search(name)
        if match:
            head = STAFF_WORD_RE.match(name[match.start():])
            if head:
                stripped = head.group(0)
    return stripped or name, department_of(line)


def staff_out_counted(line: Line) -> str:
    name = normalize(line.name)
    stripped = loose(STAFF_COUNTS.sub('', name))
    if stripped:
        return stripped
    match = STAFF_COUNTS.search(name)
    if match:
        head = STAFF_WORD_RE.match(name[match.start():])
        if head:
            return head.group(0)
    return loose(name)


def link_staff(current: list[Year], previous: list[Year], name) -> None:
    used = {id(y.previous) for y in current if y.previous}
    found = unique_pairs([y for y in current if not y.previous], [p for p in previous if id(p) not in used],
                         lambda y: (y.line.key[2], y.line.scope, y.line.names[:-1], name(y.line)))
    linked = []
    for y, p in found:
        if any(STAFF_COUNTS.search(printed(x.line.name)) for x in (y, p)):
            y.previous = p
            linked.append(y)
    link_children(linked)


def link_previous(current: list[Year], previous: list[Year]) -> None:
    link_staff(current, previous, staff_out_printed)
    roots = [y for y in current if y.parent is None]
    link_children(pair(roots, [y for y in previous if y.parent is None], lambda x, name: (x.scope, name)))
    link_children(pair(current, previous, lambda x, name: (x.scope, x.names[:-1], name, department_of(x))))
    link_staff(current, previous, staff_out_counted)


def project_id(line: Line, *salt: object) -> str:
    jurisdiction_code, _, _, *scope, path = line.key
    names = [normalize(name) for name in json.loads(path)]
    key = ['project', jurisdiction_code, *map(str, scope), names, *map(str, salt)]
    return content_id(json.dumps(key, ensure_ascii=False))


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
