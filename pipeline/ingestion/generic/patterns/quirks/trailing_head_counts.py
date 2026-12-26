import re

from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {'const': True}
COUNT = re.compile(r'(?<![0-9,(])[0-9]+(?:,[0-9]{3})*人(?:\([0-9]+(?:,[0-9]{3})*人\))?※?$')


def split(item) -> tuple[str, list]:
    found = COUNT.search(item.name)
    if found is None or found.start() == 0:
        return item.name, []
    line = item.lines[-1]
    start = next((i for i in range(len(line) - 1, -1, -1) if len(normalize(text(line[i:]))) >= len(found.group())), 0)
    return item.name[:found.start()], line[start:]
