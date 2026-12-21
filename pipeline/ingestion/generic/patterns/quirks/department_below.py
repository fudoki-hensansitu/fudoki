import re

SCOPE = 'axis'
OPTIONS = {'const': True}

CODED = re.compile(r'^【([0-9]+)】[(（]([^()（）]+)[)）]$')
BARE = re.compile(r'^【([^【】0-9０-９]+)】$')


def attach(previous, label, money, label_text: str) -> bool:
    if previous is None or money:
        return False
    shown = label_text.replace(' ', '').replace('\u3000', '')
    if (found := CODED.match(shown)) is not None and previous.code is None:
        previous.code = found.group(1)
        department = found.group(2)
    elif (found := BARE.match(shown)) is not None and previous.code is not None and previous.amounts \
            and not previous.name.endswith('】'):
        department = found.group(1)
    else:
        return False
    previous.name += f'【{department}】'
    previous.lines.append(label)
    return True
