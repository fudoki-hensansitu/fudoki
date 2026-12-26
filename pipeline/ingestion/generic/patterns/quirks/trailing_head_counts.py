import re

SCOPE = 'axis'
OPTIONS = {'const': True}
COUNT = re.compile(r'(?<![0-9(])[0-9]+人(?:\([0-9]+人\))?※?$')


def strip(name: str) -> str:
    return COUNT.sub('', name) or name
