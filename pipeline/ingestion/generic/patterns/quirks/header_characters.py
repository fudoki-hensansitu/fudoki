SCOPE = 'document'
OPTIONS = {'const': True}


def matches(word: str, header: set[str]) -> bool:
    characters = set(''.join(header))
    return bool(word) and set(word) <= characters
