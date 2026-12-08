SCOPE = 'axis'
OPTIONS = {'const': True}


def split(entries: list[tuple], single: dict) -> set[int]:
    repeated: set[int] = set()
    for i, members in list(single.items()):
        number = next(m for m in members if entries[m][2] is not None)
        if i < number:
            del single[i]
            repeated.add(i)
        else:
            single[i] = tuple(m for m in members if m >= number)
    return repeated
