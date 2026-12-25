SCOPE = 'axis'
OPTIONS = {'type': 'array', 'minItems': 1, 'items': {
    'type': 'object', 'additionalProperties': False, 'required': ['page', 'y', 'reason'],
    'properties': {'page': {'type': 'integer', 'minimum': 1}, 'y': {'type': 'number'},
                   'reason': {'type': 'string', 'minLength': 10},
                   'beside_subject': {'const': True, 'description': 'The heading is printed at the height of its 目 (福岡県の予算), where a line '
                                                                    'without a number or an amount is a remark on the 目. It is given an '
                                                                    'empty number, and a name correction takes the number out.'}}}}


def declared(item, value: list[dict]) -> bool:
    first = item.lines[0][0] if item.lines and item.lines[0] else None
    found = next((head for head in value if first is not None and first.page == head['page'] and abs(first.y0 - head['y']) < 3), None)
    if found is not None and found.get('beside_subject'):
        item.code = ''
    return found is not None
