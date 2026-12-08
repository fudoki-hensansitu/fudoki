import re

SCOPE = 'axis'
OPTIONS = {'const': True}
HINT = '職員'


def matches(raw: str) -> bool:
    return re.fullmatch(r'[0-9０-９]+人', raw) is not None
