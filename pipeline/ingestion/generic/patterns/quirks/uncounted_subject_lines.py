import dataclasses

from ingestion.generic.layout import normalize

SCOPE = 'document'
OPTIONS = {'type': 'array', 'minItems': 1, 'items': {
    'type': 'object', 'additionalProperties': False, 'required': ['name', 'kind', 'reason'],
    'properties': {'name': {'type': 'string', 'minLength': 1}, 'kind': {'type': 'string', 'minLength': 1},
                   'reason': {'type': 'string', 'minLength': 10}}}}


def _key(name: str) -> str:
    return ''.join(normalize(name or '').split())


def declared(value: list[dict], name: str | None) -> dict | None:
    return next((line for line in value if _key(line['name']) == _key(name or '')), None)


def split(value: list[dict], items: list) -> list:
    result = []
    for item in items:
        result.append(item)
        if item.code is None or item.amounts or len(item.lines) < 2:
            continue
        for cut in range(1, len(item.lines)):
            tail = item.lines[cut:]
            key = _key(''.join(g.text for line in tail for g in line))
            if declared(value, key) is None or not _key(item.name).endswith(key):
                continue
            head = _key(item.name)[:-len(key)]
            if not head:
                continue
            result[-1] = dataclasses.replace(item, lines=item.lines[:cut], name=head)
            result.append(dataclasses.replace(item, lines=tail, code=None, name=key, indent=tail[0][0].x0))
            break
    return result
