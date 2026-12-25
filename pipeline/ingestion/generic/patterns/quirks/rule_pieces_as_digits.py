from ingestion.generic.patterns import document_quirk

SCOPE = 'document'
OPTIONS = {'oneOf': [{'const': True}, {'type': 'object', 'additionalProperties': False, 'required': ['digit_separators'],
                                       'properties': {'digit_separators': {'const': True}}}]}
MARGIN = .5
MARKS = set('123456789１２３４５６７８９-－ー一=＝|lI,，')

SEPARATOR = set('1１lI|｜')
CELL = (40, 100)
FROM_LEFT, FROM_RIGHT = 5, 5
LOWER_THAN_DIGITS = 4.5
PUNCTUATION = set('、。，．・,.')


def _separator(text: str, box: list[float], cuts: list[float]) -> bool:
    if len(text) != 1 or text in PUNCTUATION:
        return False
    middle = (box[0] + box[2]) / 2
    left, right = max((x for x in cuts if x <= middle), default=None), min((x for x in cuts if x > middle), default=None)
    if left is None or right is None or not CELL[0] < right - left < CELL[1] or box[0] - left <= FROM_LEFT:
        return False
    return box[3] - box[1] < LOWER_THAN_DIGITS or (text in SEPARATOR and right - box[2] > FROM_RIGHT)


def _read_twice(observations: list[dict]) -> set[str]:
    single = [o for o in observations if o['kind'] == 'region' and o.get('bbox_pdf_pt') and len(o['raw_text'].strip()) == 1]
    twice: set[str] = set()
    for index, first in enumerate(single):
        for second in single[index + 1:]:
            a, b = first['bbox_pdf_pt'], second['bbox_pdf_pt']
            if (first['raw_text'].strip() == second['raw_text'].strip() and first['id'] not in twice
                    and min(a[2], b[2]) - max(a[0], b[0]) > (min(a[2] - a[0], b[2] - b[0])) / 2
                    and min(a[3], b[3]) - max(a[1], b[1]) > (min(a[3] - a[1], b[3] - b[1])) / 2):
                twice.add(second['id'])
    return twice


def pieces(observation_page: dict, cuts: list[float]) -> set[str]:
    observations = [o for region in observation_page['regions'] for o in region['observations']]
    worded = {o['parent_id'] for o in observations if o['kind'] == 'word' and o.get('parent_id')}
    selected = document_quirk('rule_pieces_as_digits')
    separated = selected is not None and selected.value is not True
    found = _read_twice(observations) if separated else set()
    for o in observations:
        text, box = o['raw_text'].strip(), o.get('bbox_pdf_pt')
        if o['kind'] != 'region' or not box or not 0 < len(text) <= 2:
            continue
        if separated:
            if _separator(text, box, cuts):
                found.add(o['id'])
            continue
        if text[0] not in MARKS:
            continue
        on_rule = (lambda x: box[0] + MARGIN < x < box[2] - MARGIN) if o['id'] in worded \
            else (lambda x: box[0] - MARGIN <= x <= box[2] + MARGIN)
        if any(on_rule(x) for x in cuts):
            found.add(o['id'])
    return found | {o['id'] for o in observations if o.get('parent_id') in found}
