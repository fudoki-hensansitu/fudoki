SCOPE = 'document'
OPTIONS = {'const': True}
MARGIN = .5
MARKS = set('123456789１２３４５６７８９-－ー一=＝|lI,，')


def pieces(observation_page: dict, cuts: list[float]) -> set[str]:
    observations = [o for region in observation_page['regions'] for o in region['observations']]
    worded = {o['parent_id'] for o in observations if o['kind'] == 'word' and o.get('parent_id')}
    found = set()
    for o in observations:
        text, box = o['raw_text'].strip(), o.get('bbox_pdf_pt')
        if o['kind'] != 'region' or not box or not 0 < len(text) <= 2 or text[0] not in MARKS:
            continue
        on_rule = (lambda x: box[0] + MARGIN < x < box[2] - MARGIN) if o['id'] in worded \
            else (lambda x: box[0] - MARGIN <= x <= box[2] + MARGIN)
        if any(on_rule(x) for x in cuts):
            found.add(o['id'])
    return found | {o['id'] for o in observations if o.get('parent_id') in found}
