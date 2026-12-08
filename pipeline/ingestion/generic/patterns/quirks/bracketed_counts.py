import re

from ingestion.generic.layout import normalize, text

SCOPE = 'document'
OPTIONS = {'const': True}


def ends_name(line_text: str, before: list) -> bool:
    if not re.fullmatch(r'([(（]?)[0-9]+[^0-9(（)）]{1,3}[)）]', line_text):
        return False
    shown = normalize(text(before))
    return line_text[0] in '(（' or shown.count('(') > shown.count(')')
