import re

SCOPE = 'document'
OPTIONS = {'const': True}


def ends_line(before: str, number: str) -> bool:
    return re.fullmatch(r'[0-9]{1,3}', number.strip()) is not None and re.search(r'[^\W\d_]$', before.strip()) is not None
