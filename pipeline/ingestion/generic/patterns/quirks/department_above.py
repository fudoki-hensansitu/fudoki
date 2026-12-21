import re

SCOPE = 'axis'
OPTIONS = {'const': True}

DEPARTMENT = re.compile(r'^[(（](.*(?:課|部|局|室|所|係|担当|センター|委員会|館)[)）]?)[)）]$')
MARK = re.compile(r'^[〇○●◎□■◇◆]')


def heads(entries: list, index: int, whole: str) -> str | None:
    found = DEPARTMENT.match(whole.replace(' ', '').replace('\u3000', ''))
    following = entries[index + 1] if index + 1 < len(entries) else None
    if found is None or following is None or not following[0] or MARK.match(following[0][0].text) is None:
        return None
    return found.group(1)
