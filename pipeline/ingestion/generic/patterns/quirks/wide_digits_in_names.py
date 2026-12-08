SCOPE = 'document'
OPTIONS = {'const': True}

import re

WIDE_DIGITS = re.compile(r'[０-９]+')


def in_name(runs: list[str]) -> bool:
    return all(WIDE_DIGITS.fullmatch(run) for run in runs)
