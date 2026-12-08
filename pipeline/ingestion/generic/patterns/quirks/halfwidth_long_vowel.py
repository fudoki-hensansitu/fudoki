SCOPE = 'document'
OPTIONS = {'const': True}

import re

KANA = re.compile(r'[ｦ-ﾟ]$')


def in_name(before: str, run: str) -> bool:
    return run == 'ｰ' and KANA.search(before) is not None
