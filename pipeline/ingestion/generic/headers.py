from __future__ import annotations

from ingestion.generic.patterns import load as load_pattern
from collections import Counter
from functools import cache, lru_cache
import re

SYMBOL = re.compile(r'(?:[（(][A-ZＡ-Ｚ][)）][-－−]?)+|[（(](?:百万円|千円|円)[)）]|[（(][^0-9０-９()（）][)）]|[（(][^()（）]*[％%][)）]')
SEPARATOR = '／'


def clean(segment: str) -> str:
    return SYMBOL.sub('', segment).replace('△', '').replace('▲', '').strip()


def parse(text: str, known: set[str]) -> list[str] | None:
    if not text:
        return []
    for end in range(len(text), 0, -1):
        if text[:end] in known:
            rest = parse(text[end:], known)
            if rest is not None:
                return [text[:end], *rest]
    return None


@cache
def _letters(heading: str) -> tuple:
    return tuple(sorted(Counter(c for c in heading if c not in SEPARATOR and not c.isspace()).items()))


@lru_cache(maxsize=256)
def by_characters(path: str, known: frozenset[str]) -> str | None:
    wanted = _letters(path)
    if sum(count for _, count in wanted) < 2:
        return None
    ordered = sorted(known, key=lambda h: (-len(h), h))
    whole = [heading for heading in ordered if _letters(heading) == wanted]
    if whole:
        return whole[0] if len(whole) == 1 else None
    singles = [h for h in ordered if SEPARATOR not in h]
    pairs = set()
    for first in singles:
        rest = Counter(dict(wanted))
        rest.subtract(dict(_letters(first)))
        if any(count < 0 for count in rest.values()):
            continue
        remaining = tuple(sorted((c, n) for c, n in rest.items() if n))
        for second in singles:
            if _letters(second) == remaining:
                pairs.add(tuple(sorted((first, second), key=lambda h: (-len(h), h))))
    if len(pairs) != 1:
        return None
    first, second = next(iter(pairs))
    text = path.replace(SEPARATOR, '')
    where = lambda h: min(text.find(c) for c in set(h) if c in text)
    a, b = (first, second) if where(first) <= where(second) else (second, first)
    return f'{a}{SEPARATOR}{b}'



def canonical(path: str, axis: str | None, known: set[str], kind_by_characters: bool = False,
              pattern: str | None = None) -> str:
    segments = path.split(SEPARATOR)
    for end in range(2, len(segments)):
        merged = SEPARATOR.join([''.join(segments[:end]), *segments[end:]])
        if merged in known:
            return merged
    if path in known or segments[-1] in known:
        return path
    segments = [clean(s) for s in segments]
    joined = SEPARATOR.join(segments)
    if joined in known or segments[-1] in known:
        return joined if joined in known else segments[-1]
    for start in range(1, len(segments) - 1):
        suffix = SEPARATOR.join(segments[start:])
        if suffix in known:
            return suffix
    for start in range(1, len(segments) - 1):
        merged = SEPARATOR.join([*segments[:start], segments[-1]])
        if segments[-1].startswith(segments[start]) and merged in known:
            return merged
    if segments[0]:
        matches = [candidate for candidate in known
                   if (parts := candidate.split(SEPARATOR)) and len(parts) == len(segments)
                   and parts[1:] == segments[1:] and parts[0] != segments[0]
                   and parts[0].startswith(segments[0])]
        if len(matches) == 1:
            return matches[0]
    if segments[-1] == '金額' and axis and f'{axis}{SEPARATOR}金額' in known:
        return f'{axis}{SEPARATOR}金額'
    for index in range(len(segments) - 1, -1, -1):
        parts = parse(segments[index], known)
        if parts and len(parts) >= 2:
            above = SEPARATOR.join(segments[:index])
            if above and above in known:
                return above
            if index == 0:
                return parts[0]
            return SEPARATOR.join([*segments[:index], parts[0]])
    if segments[-1].endswith('比較') and '比較' in known:
        return '比較'
    found = load_pattern("headers", pattern or ("characters" if kind_by_characters else "standard")).kind(segments, known)
    if found is not None:
        return found
    for end in range(len(segments) - 1, 0, -1):
        prefix = SEPARATOR.join(segments[:end])
        if prefix in known:
            return prefix
    found = by_characters(joined, frozenset(known))
    return found if found is not None else joined


@lru_cache(maxsize=2 ** 12)
def dictionary_header(header: str, document_kind: str) -> str:
    from ingestion.lib.node_tables import phase_dictionary
    parts = header.split('／')
    known = {label for kind, label in phase_dictionary() if kind in ('', document_kind)}
    for start in range(len(parts)):
        candidate = '／'.join(parts[start:])
        if candidate in known:
            return candidate
    return header
