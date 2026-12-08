import re

SCOPE = 'document'
OPTIONS = {'type': 'number', 'exclusiveMinimum': 0}


def align(item, digit: float, bands=()) -> None:
    from ingestion.generic.patterns import document_quirk
    cut = document_quirk('two_digit_codes_over_rules') is not None
    if item.code is not None and re.fullmatch(r'[0-9]{2,4}', item.code) \
            and not (cut and any(abs(item.indent - band.x0) <= .5 for band in bands)):
        item.indent += digit * (len(item.code) - 1)

