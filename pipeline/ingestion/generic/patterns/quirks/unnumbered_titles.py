import re

SCOPE = 'document'
OPTIONS = {'const': True}

BARE = re.compile(r'^(?:(款|項)|[(（](款|項)[)）])([^\d.．(（].*|[(（][^\d款項].*)$')
KAN = re.compile(r'^第款([^(（0-9]+)')


def title(value: str) -> tuple[str, None, str] | None:
    match = BARE.match(value)
    return (match.group(1) or match.group(2), None, match.group(3)) if match else None


def kan_title(value: str) -> str | None:
    match = KAN.match(value)
    return match.group(1) if match else None


def opens(run: str) -> bool:
    return BARE.match(run) is not None or run in ('款', '項')
