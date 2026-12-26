import re

from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {'oneOf': [{'const': True}, {'type': 'number', 'exclusiveMinimum': 1}, {
    'type': 'object', 'additionalProperties': False, 'required': ['full_line'],
    'properties': {'full_line': {'type': 'integer', 'minimum': 10}}}]}

MARK = re.compile(r'^[・･〇○●◎□■◇◆⓪①-⑳]')


def continues(previous, label, money, code, following, edge=True) -> bool:
    if previous is None or code is not None or not label or money or not previous.amounts:
        return False
    if edge is True and previous.code is not None:
        return False
    first, last = previous.lines[0][0], previous.lines[-1][0]
    height = first.y1 - first.y0
    if isinstance(edge, dict):
        return (label[0].page == last.page and MARK.match(label[0].text.strip()) is None and following != []
                and len(normalize(text(label))) < edge['full_line'] <= len(normalize(text(previous.lines[-1])))
                and abs(label[0].x0 - first.x0) <= .8 * height and -.5 * height <= label[0].y0 - last.y1 <= .8 * height)
    if label[0].page != last.page or MARK.match(label[0].text.strip()) is not None \
            or not 0 <= label[0].y0 - last.y1 <= .8 * height:
        return False
    if edge is not True and max(g.x1 - g.offset for g in previous.lines[-1]) < edge:
        return False
    if first.x0 + .5 * height < label[0].x0 <= first.x0 + 2.5 * height:
        return True
    return (edge is True and abs(label[0].x0 - first.x0) <= 1 and bool(following)
            and following[0].page == label[0].page and following[0].x0 <= label[0].x0 + 1)
