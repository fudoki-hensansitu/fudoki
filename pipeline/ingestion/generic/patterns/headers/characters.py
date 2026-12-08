from collections import Counter
from functools import lru_cache
from ingestion.generic.headers import by_characters, SEPARATOR



MIN_SUBSET_CHARS = 6
MIN_SUBSET_SHARE = .6


@lru_cache(maxsize=256)
def by_subset(segments: tuple[str, ...], known: frozenset[str]) -> str | None:
    group, printed = segments
    wanted = Counter(c for c in printed if not c.isspace())
    if sum(wanted.values()) < MIN_SUBSET_CHARS:
        return None
    found = []
    for heading in known:
        head, _, kind = heading.partition(SEPARATOR)
        if head != group or not kind or SEPARATOR in kind:
            continue
        have = Counter(kind)
        share = sum(wanted.values()) / len(kind)
        if all(have[c] >= n for c, n in wanted.items()) and share >= MIN_SUBSET_SHARE:
            found.append((share, heading))
    best = max(found, default=None)
    return best[1] if best and sum(1 for share, _ in found if share == best[0]) == 1 else None


def kind(segments, known):
    found = by_characters(segments[-1], frozenset(known)) if len(segments) > 1 else None
    if found is not None and SEPARATOR not in found:
        return found
    if len(segments) == 2:
        found = by_subset(tuple(segments), frozenset(known))
        if found is not None:
            return found
    return None
