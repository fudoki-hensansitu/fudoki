import re

from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {'const': True}
LINE = re.compile(r'([0-9]{7}|[0-9]{1,3}(?:,[0-9]{3}){2})[〇○◯O]?([^0-9〇○◯(（)）]+(?:課|室|局))[A-Za-z.。]*')


def opens(label: list) -> tuple[str, str, list] | None:
    found = LINE.fullmatch(normalize(text(label)))
    return (found.group(1).replace(',', ''), found.group(2), label) if found else None
