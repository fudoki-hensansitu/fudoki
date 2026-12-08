from ingestion.generic.layout import normalize

SCOPE = 'axis'
OPTIONS = {'const': True}


def marked(label, previous) -> bool:
    if previous is None or not previous.lines or not previous.lines[0] or not label:
        return False
    first = previous.lines[0][0]
    return len(previous.lines) == 1 and normalize(first.text)[:1] == '□' and label[0].x0 > first.x0 + 2
