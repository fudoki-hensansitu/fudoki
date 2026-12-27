from ingestion.generic.layout import DEPARTMENT_LINE, normalize, text

SCOPE = 'axis'
OPTIONS = {'const': True}


def continues(previous, label, money, code, left_slack: float) -> bool:
    return (previous is not None and code is None and bool(label) and bool(money)
            and previous.code is not None and not previous.amounts and bool(previous.lines)
            and label[0].x0 >= previous.lines[0][0].x0 - left_slack
            and DEPARTMENT_LINE.match(normalize(text(label))) is not None)
