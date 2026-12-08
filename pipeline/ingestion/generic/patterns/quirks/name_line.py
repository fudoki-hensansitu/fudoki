import re

SCOPE = 'axis'
OPTIONS = {'const': True}
LONE_NUMBER = re.compile(r'[0-9０-９]{1,2}')


def numbered(raw_text: str) -> bool:
    return LONE_NUMBER.fullmatch(raw_text.strip()) is not None


def anchor(item, lone_number) -> float | None:
    if len(item.lines) > 1 and item.lines[0] and item.lines[1] and lone_number(item.lines[0]):
        return sum((g.y0 + g.y1) / 2 for g in item.lines[1]) / len(item.lines[1])
    return None


def owner(items: list, y: float, reach, roles: tuple[str, ...]):
    centre = lambda line: sum((g.y0 + g.y1) / 2 for g in line) / len(line)
    own = [i for i in items if i.role in roles and any(line and abs(centre(line) - y) <= reach(line) for line in i.lines)]
    return max(own, key=lambda i: (i.level or 0, -abs(i.anchor - y))) if own else None
