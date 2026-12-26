import re

from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {'const': True}
COUNT = re.compile(r'(?<![0-9,(])[0-9]+(?:,[0-9]{3})*人(?:\([0-9]+(?:,[0-9]{3})*人\))?※?$')


def split(item) -> tuple[str, list]:
    if not item.name:
        return item.name, []
    segments = item.name.split('・')
    stripped = [False] * len(segments)
    counted: list = []
    for line in item.lines:
        match = COUNT.search(normalize(text(line)))
        if match is None:
            continue
        count = match.group()
        segment = next((i for i, part in enumerate(segments)
                        if not stripped[i] and part.endswith(count)), None)
        if segment is None:
            continue
        if segments[segment] == count and not any(part for j, part in enumerate(segments) if j != segment):
            continue
        segments[segment] = segments[segment][:-len(count)]
        stripped[segment] = True
        start = next((i for i in range(len(line) - 1, -1, -1)
                      if len(normalize(text(line[i:]))) >= len(count)), 0)
        counted += line[start:]
    name = '・'.join(segments)
    pos = 0
    for line in item.lines:
        line_text = normalize(text(line))
        if not line_text:
            continue
        at = name.find(line_text, pos)
        if at < 0:
            continue
        match = COUNT.search(line_text)
        end = at + len(line_text)
        pos = end
        if match is None:
            continue
        count = match.group()
        if name == count or name[end - len(count):end] != count:
            continue
        name = name[:end - len(count)] + name[end:]
        pos = end - len(count)
        start = next((i for i in range(len(line) - 1, -1, -1)
                      if len(normalize(text(line[i:]))) >= len(count)), 0)
        counted += line[start:]
    if not counted:
        return item.name, []
    return name, counted
