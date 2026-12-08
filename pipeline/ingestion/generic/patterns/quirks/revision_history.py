SCOPE = 'document'
OPTIONS = {'const': True}
HEADING = '補正経過'


def opens(whole: str) -> bool:
    return whole == HEADING
