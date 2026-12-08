SCOPE = 'document'
OPTIONS = {'const': True}


def digits(text: str) -> str:
    return text[:-1] if text.endswith('円') else text
