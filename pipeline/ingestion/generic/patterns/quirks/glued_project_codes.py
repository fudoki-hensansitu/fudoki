import re

SCOPE = 'axis'
OPTIONS = {'const': True}
GLUED = re.compile(r'([0-9]{6,7})\s*(?=[^0-9０-９\s])')


def split(raw_text: str) -> tuple[str, str] | None:
    found = GLUED.match(raw_text)
    return (found.group(1), raw_text[found.end():].strip()) if found and found.end() < len(raw_text) else None
