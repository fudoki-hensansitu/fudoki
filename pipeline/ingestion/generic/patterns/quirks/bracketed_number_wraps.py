import re

SCOPE = 'document'
OPTIONS = {'const': True}

ALONE = re.compile(r'[(（][0-9０-９]{1,2}[)）]')


def wraps(raw_text: str) -> bool:
    return ALONE.fullmatch(raw_text.strip()) is not None
