import re

from ingestion.generic.layout import normalize, text

SCOPE = 'document'
OPTIONS = {'const': True}


def keeps(parts: list, money: list) -> bool:
    if len(money) < 2 or not parts or not re.fullmatch(r'[0-9]{1,2}', normalize(text(money[0]))):
        return False
    height = money[0][0].y1 - money[0][0].y0
    return (money[0][0].x0 - parts[-1][-1].x1 < 2 * height
            and money[1][0].x0 - money[0][-1].x1 > 4 * height)
