import re

from ingestion.generic.layout import normalize

SCOPE = 'axis'
OPTIONS = {'const': True}
SHARE = re.compile(r'〔([^〔〕]+?)([0-9]{1,3}(?:,[0-9]{3})*)〕')


def split(label: list, cut) -> tuple[list, list] | None:
    joined = ''.join(g.text for g in label)
    found = SHARE.fullmatch(normalize(joined))
    if found is None or len(joined) != len(normalize(joined)):
        return None
    head, rest = cut(label, found.start(2))
    amount, closing = cut(rest, found.end(2) - found.start(2))
    return head + closing, amount


def heading(name: str) -> bool:
    return re.fullmatch(r'〔[^〔〕]+〕', normalize(name)) is not None
