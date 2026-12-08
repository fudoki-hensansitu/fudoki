import re

SCOPE = 'document'
OPTIONS = {'const': True}


def repeated(stack: list, item):
    code = re.sub(r'\s', '', item.code or '')
    codes = [re.sub(r'\s', '', s.code) for s in stack if s.code]
    if not stack or not stack[-1].code:
        return None
    return stack[-1] if any(''.join(codes[-k:]) == code for k in range(2, len(codes) + 1)) else None
