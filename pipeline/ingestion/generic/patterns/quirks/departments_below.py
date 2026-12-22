import re

from ingestion.generic.layout import normalize
from ingestion.generic.observe import Word

SCOPE = 'document'
OPTIONS = {'const': True}
DEPARTMENT = re.compile(r'〔([^〔〕0-9]+)〕')
REACH = 2.5


def _shown(line: list[Word]) -> str:
    return normalize(''.join(w.text for w in line)).replace(' ', '')


def join(printed: list[list[Word]], priced) -> list[Word]:
    result: list[list[Word]] = []
    owner = None
    for line in printed:
        below = DEPARTMENT.fullmatch(_shown(line))
        if below is not None and owner is not None:
            row, amount, last = owner
            height = line[0].y1 - line[0].y0
            if line[0].x0 > amount.x1 and line[0].y0 - last.y1 <= REACH * height:
                start = next((i for i, w in enumerate(row) if w.x0 > amount.x1), len(row))
                above = DEPARTMENT.fullmatch(_shown(row[start:]))
                first = row[start] if start < len(row) else line[0]
                names = ([above.group(1)] if above is not None else []) + [below.group(1)]
                row[start:] = [Word('〔' + '・'.join(names) + '〕', first.x0, amount.y0,
                                    max(w.x1 for w in row[start:] + line), amount.y1)]
                owner = row, amount, line[0]
                continue
        row = list(line)
        result.append(row)
        priced_at = next((i for i in range(len(row) - 1, 0, -1) if priced(row[i])), None)
        if priced_at is not None and (priced_at == len(row) - 1 or DEPARTMENT.fullmatch(_shown(row[priced_at + 1:]))):
            owner = row, row[priced_at], row[priced_at]
    return [w for row in result for w in row]
