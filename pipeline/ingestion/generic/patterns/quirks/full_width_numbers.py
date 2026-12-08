import re

SCOPE = 'axis'
OPTIONS = {'oneOf': [{'const': True}, {
    'type': 'object', 'additionalProperties': False, 'required': ['stop_ends_number'],
    'properties': {'stop_ends_number': {'const': True}}}]}
FULL_WIDTH_NUMBERED = re.compile(r'[０-９]{1,2}．(?![0-9０-９])')
STOPPED = re.compile(r'([0-9０-９]{1,2})．')


def stop_ends(value) -> bool:
    return isinstance(value, dict) and bool(value.get('stop_ends_number'))


def numbered(raw_text: str, value=True) -> bool:
    return (FULL_WIDTH_NUMBERED.match(raw_text) is not None
            or (stop_ends(value) and STOPPED.match(raw_text) is not None))


def split(raw_text: str, value) -> tuple[str, str] | None:
    found = STOPPED.match(raw_text) if stop_ends(value) else None
    return (found.group(1), raw_text[found.end():]) if found and found.end() < len(raw_text) else None


def name_start(label, value) -> float | None:
    found = STOPPED.match(''.join(g.text for g in label)) if stop_ends(value) and label else None
    if found is None:
        return None
    height = label[0].y1 - label[0].y0
    return label[0].x0 + sum(height / 2 if c.isascii() else height for c in found.group(1)) + height
