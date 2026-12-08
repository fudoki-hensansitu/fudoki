import re

SCOPE = 'document'
OPTIONS = {'const': True}

MARK = re.compile(r'^[△▲][.．]?\s*')


def strip(name: str) -> str:
    return MARK.sub('', name)
