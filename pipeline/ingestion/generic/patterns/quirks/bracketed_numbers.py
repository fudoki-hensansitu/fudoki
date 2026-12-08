import re

SCOPE = 'document'
OPTIONS = {'const': True}

OPENED = re.compile(r'^[(（]([0-9０-９]{1,4})(.?)')


def split(line_text: str) -> tuple[str | None, str] | None:
    found = OPENED.match(line_text)
    if found is None:
        return None
    if found.group(2) in (')', '）'):
        return found.group(1), line_text[found.end():].strip()
    return None, line_text
