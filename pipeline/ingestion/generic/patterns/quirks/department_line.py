import re

from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {'const': True}

DEPARTMENT = re.compile(r'^(?:【[^【】]+】|】)(?:<[0-9,]+>)?$')


def continues(previous, label, money, code, left_slack: float) -> bool:
    return (previous is not None and code is None and bool(label) and bool(money)
            and previous.code is not None and not previous.amounts and bool(previous.lines)
            and label[0].x0 >= previous.lines[0][0].x0 - left_slack
            and DEPARTMENT.match(normalize(text(label))) is not None)
