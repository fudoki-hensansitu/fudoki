import re

SCOPE = 'document'
OPTIONS = {'const': True}

MARK = re.compile(r'^廃([款項目])\s*(\S.*)$')


def split(name: str) -> tuple[str, str] | None:
    found = MARK.match(name)
    return (found.group(1), found.group(2)) if found else None
