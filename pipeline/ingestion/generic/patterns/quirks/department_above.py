import re

SCOPE = 'axis'
OPTIONS = {'const': True}

DEPARTMENT = re.compile(r'^[(（](.*(?:課|部|局|室|所|係|担当|センター|委員会|館)[)）]?)[)）]$')
GROUP = re.compile(r'^[(（].+[)）]$')
MARK = re.compile(r'^[〇○●◎□■◇◆]')
BULLET = re.compile(r'^[・･(（\[【]')


def opens(entries: list, index: int, whole: str, previous) -> tuple[str | None] | None:
    printed = whole.replace(' ', '').replace('\u3000', '')
    found = DEPARTMENT.match(printed)
    if found is None and GROUP.match(printed) is None:
        return None
    label = entries[index][0]
    following = entries[index + 1] if index + 1 < len(entries) else None
    if not (_apart(label, previous, found is not None) or following is not None and following[0]
            and (found is not None and MARK.match(following[0][0].text)
                 or following[2] is None and _unmarked_head(label, following[0]))):
        return None
    return (found.group(1) if found is not None else None,)


def _apart(label: list, previous, department: bool) -> bool:
    if previous is None:
        return False
    first, last, size = previous.lines[0][0], previous.lines[-1][0], label[0].y1 - label[0].y0
    return (label[0].x0 <= first.x0 - .3 * size
            or department and (MARK.match(first.text) is not None and label[0].x0 < first.x0 + size
                               or label[0].page == last.page and label[0].y0 - last.y1 > size))


def _unmarked_head(label: list, following: list) -> bool:
    head = following[0]
    size = head.y1 - head.y0
    return (not BULLET.match(head.text) and abs(head.x0 - label[0].x0) <= 1.5 * size
            and head.page == label[-1].page and -.5 * size < head.y0 - label[-1].y1 <= 3 * size)
