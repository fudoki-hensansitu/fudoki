import re

SCOPE = 'axis'
OPTIONS = {'const': True}


def heading(name: str) -> bool:
    office = re.fullmatch(r'([^\[\]]+)\[([^\[\]]+)\]', name)
    return office is not None and office.group(1) == office.group(2)
