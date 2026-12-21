import re

SCOPE = 'axis'
OPTIONS = {'const': True}

LINE = re.compile(r'^【([0-9]+)】[(（]([^()（）]+)[)）]$')


def attach(previous, label, money, label_text: str) -> bool:
    found = LINE.match(label_text.replace(' ', '').replace('\u3000', ''))
    if found is None or previous is None or money or previous.code is not None:
        return False
    previous.code = found.group(1)
    previous.name += f'【{found.group(2)}】'
    previous.lines.append(label)
    return True
