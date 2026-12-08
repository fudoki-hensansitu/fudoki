from ingestion.generic.tree import shape_of

SCOPE = 'axis'
OPTIONS = {'type': 'string', 'minLength': 1}
KIND = '積算'


def within(raw: str, item, inside: bool, heading: str) -> bool:
    if raw.startswith(heading):
        return True
    if item.code is not None or shape_of(item) is not None:
        return False
    return inside
