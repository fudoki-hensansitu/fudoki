from dataclasses import replace
import re

SCOPE = 'axis'
OPTIONS = {'const': True}

NUMBERED = re.compile(r'^[(（][0-9０-９]{1,2}[)）](?![0-9０-９,，)）]*$)')


def numbered(raw: str) -> bool:
    return NUMBERED.match(raw) is not None


def tighten(item) -> None:
    first = item.lines[0][0]
    item.lines[0] = [replace(first, text=re.sub(r'\s+', '', first.text)), *item.lines[0][1:]]
