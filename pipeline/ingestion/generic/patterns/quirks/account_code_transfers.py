from ingestion.generic.notes import kind_of

SCOPE = 'document'
OPTIONS = {'const': True}


def below(previous, label_text: str) -> bool:
    from ingestion.generic.tree import is_account_code
    return is_account_code(previous.name) and kind_of(label_text, words=True) is not None
