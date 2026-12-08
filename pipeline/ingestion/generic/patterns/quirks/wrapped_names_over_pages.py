SCOPE = 'axis'
OPTIONS = {'const': True}


def runs_on(previous, first) -> bool:
    return (previous.role in ('node', 'note') and previous.code is not None and not previous.amounts and previous.lines
            and first.role == 'node' and first.code is None and first.level is None
            and bool(first.amounts) and bool(first.name) and bool(first.lines) and 0 < first.page - previous.page <= 2)
