import re

from ingestion.generic.layout import text

SCOPE = 'axis'
OPTIONS = {'const': True}
CODE = re.compile(r'[0-9]{7,8}')


def split_words(label) -> tuple[str, str] | None:
    if len(label) < 2 or not CODE.fullmatch(label[0].text.strip()):
        return None
    return label[0].text.strip(), text(label[1:]).strip()
