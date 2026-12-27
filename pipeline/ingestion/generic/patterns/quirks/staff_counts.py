import re

from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {
    'type': 'array',
    'items': {
        'type': 'object',
        'additionalProperties': False,
        'required': ['page', 'observed_name', 'stripped_name', 'reason'],
        'properties': {
            'id': {'type': 'string', 'minLength': 1},
            'page': {'type': 'integer'},
            'code': {'type': 'string', 'minLength': 1},
            'y': {'type': 'number'},
            'observed_name': {'type': 'string', 'minLength': 1},
            'stripped_name': {'type': 'string', 'minLength': 1},
            'reason': {'type': 'string', 'minLength': 1},
        },
    },
}

COUNT = re.compile(r'(?<![0-9,(])[0-9]+(?:,[0-9]{3})*人(?:\([0-9]+(?:,[0-9]{3})*人\))?※?')


def declarations(workflow):
    rules = []
    for axis in ((workflow or {}).get('hierarchy') or {}).get('breakdown', {}).values():
        rules.extend(((axis or {}).get('quirks') or {}).get('staff_counts', ()))
    return rules


def as_corrections(workflow):
    return [{'page': rule['page'], 'code': rule.get('code'), 'y': rule.get('y'),
             'observed_name': rule['observed_name'], 'corrected_name': rule['stripped_name']}
            for rule in declarations(workflow)]


def note_of(rule):
    return f"{rule['page']}頁 {rule['observed_name']}→{rule['stripped_name']}"


def check_applied_rules(rules, notes):
    applied = {(note.get('page'), note.get('text')) for note in notes if note.get('kind') == 'head count removal'}
    for rule in rules:
        if (rule['page'], note_of(rule)) not in applied:
            raise ValueError(f'staff_counts did not apply: {rule}')


def check_applied(workflow, notes):
    check_applied_rules(declarations(workflow), notes)


def _removed_span(observed, stripped):
    prefix = 0
    while prefix < len(observed) and prefix < len(stripped) and observed[prefix] == stripped[prefix]:
        prefix += 1
    suffix = 0
    while (suffix < len(observed) - prefix and suffix < len(stripped) - prefix
           and observed[len(observed) - 1 - suffix] == stripped[len(stripped) - 1 - suffix]):
        suffix += 1
    if prefix + suffix != len(stripped):
        raise ValueError(f'staff_counts cannot remove a span to reach {stripped!r} from {observed!r}')
    return prefix, len(observed) - suffix


def _glyph_offsets(lines):
    offsets = []
    position = 0
    for line in lines:
        for glyph in line:
            length = len(normalize(glyph.text))
            offsets.append((position, position + length, glyph))
            position += length
    return offsets


def strip(item, value):
    if not item.name:
        return item.name, [], None
    name = normalize(item.name)
    matches = [rule for rule in value
               if rule['page'] == item.page
               and (rule.get('code') is None or normalize(rule['code']) == normalize(item.code or ''))
               and normalize(rule['observed_name']) == name
               and (rule.get('y') is None or abs(item.y0 - rule['y']) <= 3)]
    if not matches:
        return item.name, [], None
    if len(matches) > 1:
        raise ValueError(f'staff_counts matches more than one rule: {item.page} {name!r}')
    rule = matches[0]
    observed = normalize(rule['observed_name'])
    stripped = normalize(rule['stripped_name'])
    start, end = _removed_span(observed, stripped)
    joined = ''.join(normalize(text(line)) for line in item.lines)
    offset = joined.find(name)
    if offset < 0:
        raise ValueError(f'staff_counts cannot map the name to its lines: {item.page} {name!r}')
    offsets = _glyph_offsets(item.lines)
    counted = []
    for match in COUNT.finditer(observed[start:end]):
        match_start, match_end = offset + start + match.start(), offset + start + match.end()
        counted.extend(glyph for glyph_start, glyph_end, glyph in offsets
                       if glyph_start >= match_start and glyph_end <= match_end)
    return stripped, counted, note_of(rule)
