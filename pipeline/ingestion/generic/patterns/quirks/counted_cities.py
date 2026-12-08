import re

SCOPE = 'document'
OPTIONS = {'const': True}


def counted(first_word: str, raw: str) -> bool:
    return (re.match(r'[0-9]+市(?![民長立役議内外政営有史街場道域制況販部])', first_word) is not None
            or re.match(r'[0-9]+[×✕]', raw) is not None)
