from dataclasses import replace
import re

SCOPE = 'axis'
OPTIONS = {'const': True}

NUMBERED = re.compile(r'^[(（][0-9０-９]{1,2}[)）](?![0-9０-９,，)）]*$)')


def numbered(raw: str) -> bool:
    return NUMBERED.match(raw) is not None


def tighten(item) -> None:
    line = list(item.lines[0])
    for index, glyph in enumerate(line):
        line[index] = replace(glyph, text=re.sub(r'\s+', '', glyph.text))
        if re.search(r'[)）]', glyph.text):
            break
    item.lines[0] = line
