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
    if following is None:
        if previous is None or label[0].x0 > previous.lines[0][0].x0 - .3 * (label[0].y1 - label[0].y0):
            return None
    elif not following[0] or not (found is not None and MARK.match(following[0][0].text)
                                  or following[2] is None and _unmarked_head(label, following[0])):
        return None
    return (found.group(1) if found is not None else None,)


def _unmarked_head(label: list, following: list) -> bool:
    head = following[0]
    size = head.y1 - head.y0
    return (not BULLET.match(head.text) and abs(head.x0 - label[0].x0) <= 1.5 * size
            and head.page == label[-1].page and 0 < head.y0 - label[-1].y1 <= 3 * size)
