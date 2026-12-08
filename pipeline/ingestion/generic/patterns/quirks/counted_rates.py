import re

SCOPE = 'document'
OPTIONS = {'const': True}


def counted(first_word: str, raw: str) -> bool:
    return re.match(r'[0-9]+(?:件|月|人|回|日|台|か所|箇所)(?:に?つき|当たり|あたり)', raw) is not None
