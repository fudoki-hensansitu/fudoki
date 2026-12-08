import re

SCOPE = 'document'
OPTIONS = {'const': True}


def reckoning(joined: str, formula: re.Pattern, price: str) -> bool:
    match = re.fullmatch(rf'(.+?)[－-]{price}', joined)
    return match is not None and formula.fullmatch(match.group(1)) is not None
