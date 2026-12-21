import re

SCOPE = 'axis'
OPTIONS = {'const': True}

MARK = re.compile(r'^[・･〇○●◎□■◇◆⓪①-⑳]')


def continues(previous, label, money, code, following) -> bool:
    if previous is None or code is not None or not label or money or previous.code is not None or not previous.amounts:
        return False
    first, last = previous.lines[0][0], previous.lines[-1][0]
    height = first.y1 - first.y0
    if label[0].page != last.page or MARK.match(label[0].text.strip()) is not None \
            or not 0 <= label[0].y0 - last.y1 <= .8 * height:
        return False
    if first.x0 + .5 * height < label[0].x0 <= first.x0 + 2.5 * height:
        return True
    return (abs(label[0].x0 - first.x0) <= 1 and bool(following)
            and following[0].page == label[0].page and following[0].x0 <= label[0].x0 + 1)
