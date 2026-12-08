from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {'const': True}


def heads(entries: list[tuple], index: int) -> bool:
    if index + 1 >= len(entries):
        return False
    label, money, _, _ = entries[index + 1]
    if label or len(money) != 1:
        return False
    shown = normalize(text(money[0]))
    return shown[:1] in ('(', '（') and shown[-1:] in (')', '）')
