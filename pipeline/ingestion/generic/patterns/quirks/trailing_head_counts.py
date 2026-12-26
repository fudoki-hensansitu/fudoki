from ingestion.generic.layout import HEAD_COUNT_END as COUNT, normalize, text

SCOPE = 'axis'
OPTIONS = {'const': True}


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
    if not counted:
        return item.name, []
    return name, counted
