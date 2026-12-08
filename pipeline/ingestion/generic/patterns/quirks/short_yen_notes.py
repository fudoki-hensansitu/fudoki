import re

SCOPE = 'document'
OPTIONS = {'const': True}

SHORT_YEN = re.compile(r'([△▲]?[0-9]{1,3})\s*円')


def digits(line: str) -> int | None:
    found = SHORT_YEN.fullmatch(line.strip())
    return len(found.group(1)) if found else None
