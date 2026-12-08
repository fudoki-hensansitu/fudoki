import re

SCOPE = 'document'
OPTIONS = {'const': True}


def inside(item: dict, children: list, cuts: list[float]):
    if len(children) != 1 or not re.fullmatch(r'[0-9,]+', item['raw_text'].strip()) \
            or children[0].text.strip() != item['raw_text'].strip():
        return None
    x0, _, x1, _ = item['bbox_pdf_pt']
    word = children[0]
    if any(x0 + 1 < x < x1 - 1 for x in cuts) and not any(word.x0 < x < word.x1 for x in cuts):
        return word
    return None
