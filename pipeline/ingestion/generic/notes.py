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


def annotation_keyword(label: str) -> str | None:
    key = normalize(label)
    matches = [(found.end(), len(keyword), keyword) for keyword, kind in dictionary()
               for found in re.finditer(re.escape(keyword), key)]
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
