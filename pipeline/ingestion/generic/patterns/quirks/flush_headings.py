SCOPE = 'axis'
OPTIONS = {'type': 'array', 'minItems': 1, 'items': {
    'type': 'object', 'additionalProperties': False, 'required': ['page', 'y', 'reason'],
    'properties': {'page': {'type': 'integer', 'minimum': 1}, 'y': {'type': 'number'},
                   'reason': {'type': 'string', 'minLength': 10}}}}


def declared(item, value: list[dict]) -> bool:
    first = item.lines[0][0] if item.lines and item.lines[0] else None
    return first is not None and any(first.page == head['page'] and abs(first.y0 - head['y']) < 3 for head in value)
