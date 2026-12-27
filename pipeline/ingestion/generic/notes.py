from __future__ import annotations

from functools import cache
import re

from ingestion.generic.layout import normalize
from ingestion.lib.annotations import annotation_dictionary

OWN_CELL_KEYWORDS = frozenset({'月額', '1回…円'})
TRANSFER_WORDS = re.compile(r'同[款項目]|第?[0-9]+[款項目節]|[款項目節]へ|[へか]ら?流用|から$|へ$')
RESERVE_WORDS = re.compile(r'予備費|充当')
NOTE_WORD = re.compile(r'(?:予備費)?(?:充当|充用|流用|不用額)')


@cache
def dictionary() -> tuple[tuple[str, str], ...]:
    return tuple((normalize(row['keyword']), row['kind']) for row in annotation_dictionary()
                 if row['keyword'] not in OWN_CELL_KEYWORDS)


NOTE_CONTINUES = frozenset('の増減額中分')


def _continues_name(rest: str) -> bool:
    if not rest or rest[0] in NOTE_CONTINUES or len(rest) == 1:
        return False
    return rest[0].isalpha()


def annotation_keyword(label: str) -> str | None:
    key = normalize(label)
    matches = []
    for keyword, kind in dictionary():
        start = 0
        while True:
            at = key.find(keyword, start)
            if at < 0:
                break
            if at != 0 or not _continues_name(key[at + len(keyword):]):
                matches.append((at + len(keyword), len(keyword), keyword))
            start = at + 1
    return max(matches)[2] if matches else None


def kind_of(label: str, *, words: bool = False) -> str | None:
    key = normalize(label)
    keyword = annotation_keyword(label)
    if keyword is not None:
        return dict(dictionary())[keyword]
    if words:
        if TRANSFER_WORDS.search(key):
            return '流用'
        if RESERVE_WORDS.search(key):
            return '充用'
    return None


def reads_as_note(label: str) -> bool:
    return kind_of(label) is not None or NOTE_WORD.fullmatch(normalize(label)) is not None
