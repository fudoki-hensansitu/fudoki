import re

SCOPE = 'document'
OPTIONS = {'const': True}

RATIO = re.compile(r'[△▲\-]?[0-9]{1,3}\.[0-9]{1,2}')
REASON = '構成割合・増減率の欄（％）。金額の欄ではない。'


def is_ratio(band) -> bool:
    from ingestion.generic.layout import lines, normalize, reading
    texts = [normalize(reading(line)) for line in lines(band.words)]
    digits = [text for text in texts if re.search(r'[0-9]', text)]
    return bool(digits) and all(RATIO.fullmatch(text) for text in digits)
