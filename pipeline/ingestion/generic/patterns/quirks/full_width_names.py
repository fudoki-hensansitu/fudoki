import re

SCOPE = 'document'
OPTIONS = {'const': True}

FULL_WIDTH = re.compile(r'[０-９]')


def names(raw_text: str) -> bool:
    return FULL_WIDTH.match(raw_text) is not None
