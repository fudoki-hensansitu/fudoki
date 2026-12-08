import re

SCOPE = 'document'
OPTIONS = {'const': True}


def set_right(item) -> bool:
    return re.fullmatch(r'[0-9]{1,2}', item.code) is not None and item.glyphs[0].text.startswith(item.code)
