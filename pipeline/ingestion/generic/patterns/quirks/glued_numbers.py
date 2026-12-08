SCOPE = 'axis'
OPTIONS = {'type': 'object', 'minProperties': 1, 'additionalProperties': {'type': 'string', 'pattern': '^[0-9]+$'}}


def number(raw: str, value: dict) -> str | None:
    found = None
    for start, held in value.items():
        if raw.startswith(start):
            found = held
    return found
