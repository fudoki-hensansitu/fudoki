SCOPE = 'document'
OPTIONS = {'const': True}


def _over(a, b) -> bool:
    return bool(a and b) and min(a[2], b[2]) > max(a[0], b[0]) and min(a[3], b[3]) > max(a[1], b[1])


def kept(observation_page: dict) -> set[str]:
    boxes = {o['id']: o.get('bbox_pdf_pt') for region in observation_page['regions'] for o in region['observations']}
    ids = {i for region in observation_page['regions'] for i in region.get('supersedes', ())
           if boxes.get(i) and not any(_over(o.get('bbox_pdf_pt'), boxes[i]) for o in region['observations']
                                       if not o.get('parent_id'))}
    ids -= {i for region in observation_page['regions'] for i in region.get('supersedes', ())
            if any(_over(o.get('bbox_pdf_pt'), boxes.get(i)) for o in region['observations'] if not o.get('parent_id'))}
    return ids | {o['id'] for region in observation_page['regions'] for o in region['observations']
                  if o.get('parent_id') in ids}
