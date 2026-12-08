import re

SCOPE = 'axis'
OPTIONS = {'type': 'string', 'minLength': 1}

AMOUNT = re.compile(r'[△▲]?[0-9]{1,3}(?:,[0-9]{3})*')


def amount_length(shown: str, unit: str) -> int | None:
    if shown.endswith(unit) and AMOUNT.fullmatch(shown[:-len(unit)]):
        return len(shown) - len(unit)
    return None
