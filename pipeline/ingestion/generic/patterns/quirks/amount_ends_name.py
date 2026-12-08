SCOPE = 'axis'
OPTIONS = {'const': True}
SHORT_CHARS = 1.5
ROW_APART = 1.8


def ends(column_amounts: list, previous, label: list, limit: float | None) -> bool:
    if previous is None or not previous.lines or not previous.lines[-1]:
        return False
    line = previous.lines[-1]
    middle = (line[0].y0 + line[0].y1) / 2
    if any(a.page == line[0].page and a.y0 < middle < a.y1 for a in column_amounts or ()):
        return True
    height = line[0].y1 - line[0].y0
    if label and label[0].page == line[0].page and label[0].y0 - line[0].y0 > ROW_APART * height:
        return True
    right = previous.group.x1 if limit is None else min(limit, previous.group.x1)
    characters = len(''.join(g.text for g in line).replace(' ', ''))
    return (max(g.x1 for g in line) < right - SHORT_CHARS * height
            and characters < int((right - line[0].x0) / height) - SHORT_CHARS)
