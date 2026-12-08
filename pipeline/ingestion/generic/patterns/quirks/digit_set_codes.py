import re

SCOPE = 'document'
OPTIONS = {'type': 'number', 'exclusiveMinimum': 0}
DROPPED = ('×', '✕')


def align(items: list, digit: float) -> None:
    for item in items:
        first = item.lines[0] if item.lines else []
        if item.code is not None and re.fullmatch(r'[0-9]{2,4}', item.code):
            item.indent += digit * (len(item.code) - 1)
        elif item.code is None and len(first) > 1 and first[0].text in DROPPED:
            item.indent = first[1].x0 - 2 * digit


def measure(items: list, digit: float) -> None:
    for item in items:
        first = item.lines[0][0] if item.lines and item.lines[0] else None
        if (item.code is not None and first is not None and re.fullmatch(r'[0-9]{1,4}', item.code)
                and first.text.startswith(item.code) and len(first.text) > len(item.code)):
            item.indent = first.x0 + digit * (len(item.code) + 1)
