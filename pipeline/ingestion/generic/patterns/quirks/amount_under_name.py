import re

SCOPE = 'axis'
OPTIONS = {'const': True}
AMOUNT = re.compile(r'[0-9]{3,}|[0-9]{1,3}(?:,[0-9]{3})+')


def amount(group, label: list, line_text: str, previous: tuple | None) -> bool:
    return (not group.subject and AMOUNT.fullmatch(line_text) is not None
            and label[0].x0 > (group.x0 + group.x1) / 2
            and previous is not None and previous[0] and not previous[1] and previous[3] != '')
