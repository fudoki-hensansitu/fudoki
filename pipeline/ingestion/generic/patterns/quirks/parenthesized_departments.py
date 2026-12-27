import re

from ingestion.generic.layout import normalize

SCOPE = 'axis'
OPTIONS = {'const': True}
DEPARTMENT = re.compile(r'[^、()（）]+(?:課|部|局|室|所|係|センター|委員会|館)')
TAIL = re.compile(r'^(.*)[(（]([^()（）]+)[)）]$')


def split(item) -> tuple[str, str] | None:
    found = TAIL.match(normalize(item.name))
    if found is None or not found.group(1):
        return None
    if not all(DEPARTMENT.fullmatch(part) for part in found.group(2).split('、')):
        return None
    return found.group(1), found.group(2)
