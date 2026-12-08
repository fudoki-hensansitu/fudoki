SCOPE = 'axis'
OPTIONS = {'const': True}
KIND = '積算'


def note(item, mark, before) -> bool:
    waiting = before is not None and before.role == 'node' and before.code is not None and not before.amounts
    return item.code is None and mark is None and not waiting
