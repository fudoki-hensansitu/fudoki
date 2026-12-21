import re

from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {'const': True}
WHOLE = re.compile(r'^[(（][^()（）]+[)）]$')


def unclosed(name: str) -> bool:
    return name.count('(') + name.count('（') > name.count(')') + name.count('）')


def continues(previous, label, money, code, marked: bool, name_start: float) -> bool:
    if previous is None or code is not None or not label or money or marked or not previous.amounts or not previous.lines:
        return False
    open_ = unclosed(previous.name)
    if not (open_ or WHOLE.match(normalize(text(label)))):
        return False
    first, last = previous.lines[0][0], previous.lines[-1][0]
    height = first.y1 - first.y0
    if not first.x0 - 3 <= label[0].x0 <= name_start + height:
        return False
    return label[0].page == last.page and -.3 * height <= label[0].y0 - last.y1 <= .8 * height


def runs_on(previous, first) -> bool:
    if not (previous.role == 'node' and previous.amounts and previous.lines and unclosed(previous.name)
            and first.code is None and not first.amounts and first.name and first.lines
            and 0 < first.page - previous.page <= 2):
        return False
    head, start = previous.lines[0][0], first.lines[0][0]
    height = head.y1 - head.y0
    return head.x0 - head.offset - 3 <= start.x0 - start.offset <= previous.indent - head.offset + height
