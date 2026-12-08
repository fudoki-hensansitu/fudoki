from ingestion.generic.observe import Page

SCOPE = 'document'
OPTIONS = {'const': True}


def split(page: Page) -> None:
    from ingestion.generic.layout import split_digits_at_rules
    verticals = [r for r in page.rules if r.vertical]
    page.words = [piece for word in page.words for piece in split_digits_at_rules(word, verticals)]
