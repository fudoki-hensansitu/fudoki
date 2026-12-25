from __future__ import annotations

from functools import lru_cache
import re
import unicodedata

_AMOUNT = re.compile(r'(?P<sign>[△▲\-])?(?P<digits>[0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)')
_BRACKETS = [('(', ')'), ('<', '>'), ('[', ']')]
_DASHES = ('－', '―', '—', '-', 'ー')
FISCAL_YEAR_PATTERN = (r'^(?:明治|大正|昭和|平成|令和)\s*(?:元|\d+)'
                       r'(?:\s*[~〜\-・,、]\s*(?:(?:明治|大正|昭和|平成|令和)\s*)?(?:元|\d+))*\s*年度$')
_YEAR_NOTATION = re.compile(FISCAL_YEAR_PATTERN)


def is_fiscal_year_notation(text: object) -> bool:
    if text is None:
        return False
    return _YEAR_NOTATION.match(unicodedata.normalize('NFKC', str(text)).strip()) is not None


def parse_amount(value: object) -> int | None:
    return None if value is None else _parsed(str(value))


@lru_cache(maxsize=2 ** 16)
def _parsed(value: str) -> int | None:
    text = unicodedata.normalize('NFKC', value)
    text = re.sub(r'\s+', '', text).replace('−', '-').removeprefix('円').removesuffix('円')
    for opening, closing in _BRACKETS:
        if text.startswith(opening) and text.endswith(closing):
            text = text[1:-1]
            break
    match = _AMOUNT.fullmatch(text)
    if match is None:
        return None
    number = int(match['digits'].replace(',', ''))
    return -number if match['sign'] else number


def number(text: object) -> int | None:
    if text is not None and str(text).strip() in _DASHES:
        return 0
    return parse_amount(text)
