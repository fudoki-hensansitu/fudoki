import re

SCOPE = 'axis'
OPTIONS = {'const': True}

DEPARTMENT = re.compile(r'^[(（](.*(?:課|部|局|室|所|係|担当|センター|委員会|館)[)）]?)[)）]$')
MARK = re.compile(r'^[〇○●◎□■◇◆]')
BULLET = re.compile(r'^[・･(（\[【]')


def heads(entries: list, index: int, whole: str) -> str | None:
    found = DEPARTMENT.match(whole.replace(' ', '').replace('\u3000', ''))
    following = entries[index + 1] if index + 1 < len(entries) else None
    if found is None or following is None or not following[0]:
        return None
    if MARK.match(following[0][0].text) is None and (following[2] is not None
                                                     or not _unmarked_head(entries[index][0], following[0])):
        return None
    return found.group(1)


def _unmarked_head(label: list, following: list) -> bool:
    head = following[0]
    size = head.y1 - head.y0
    return (not BULLET.match(head.text) and abs(head.x0 - label[0].x0) <= 1.5 * size
            and head.page == label[-1].page and 0 < head.y0 - label[-1].y1 <= 3 * size)
