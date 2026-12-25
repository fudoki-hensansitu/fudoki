import re

SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {
    'type': 'object', 'additionalProperties': False, 'required': ['declared'],
    'properties': {'declared': {
        'type': 'array', 'minItems': 1,
        'description': 'The titles printed with neither a number nor 款・項 over the table of an abolished 項 (福岡県の予算), by name. '
                       'Each opens with an empty number, or the first line of a page would run on from the name before it; '
                       'a name correction then takes the number out.',
        'items': {'type': 'object', 'additionalProperties': False, 'required': ['level', 'name'], 'properties': {
            'level': {'enum': ['款', '項']}, 'name': {'type': 'string', 'minLength': 1}}}}}}]}
GAP = 6


def _bare(value: str, amounted: bool) -> bool:
    return bool(value) and not amounted and not re.search(r'[0-9０-９]', value)


def _under(upper, lower) -> bool:
    return upper[0].page == lower[0].page and 0 <= min(g.y0 for g in lower) - max(g.y1 for g in upper) <= GAP


def declared(entries: list, titles: list[dict]) -> list:
    levels = {title['name']: title['level'] for title in titles}
    return [title or ((levels[value], '', value) if value in levels else None) for title, value, _, _ in entries]


def assign(entries: list) -> list:
    from ingestion.generic.patterns import document_quirk
    quirk = document_quirk('codeless_titles')
    if quirk is not None and isinstance(quirk.value, dict):
        return declared(entries, quirk.value['declared'])
    found = [e[0] for e in entries]
    for i, (title, value, glyphs, amounted) in enumerate(entries):
        if title is not None or not _bare(value, amounted):
            continue
        above = entries[i - 1] if i else None
        below = entries[i + 1] if i + 1 < len(entries) else None
        if above is not None and found[i - 1] is not None and found[i - 1][0] == '款' and _under(above[2], glyphs):
            found[i] = ('項', None, value)
        elif below is not None and below[0] is None and _bare(below[1], below[3]) and _under(glyphs, below[2]):
            found[i] = ('款', None, value)
    return found
