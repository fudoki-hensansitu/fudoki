import re

SCOPE = 'document'
OPTIONS = {'const': True}
LEFT = 150.


def ruled(box: list, page_: dict, logicals_: list) -> bool:
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    here = [b for logical in logicals_ for b in logical.bands if b.page == page_['page_number']
            and b.x0 - b.offset - 4 < cx < b.x1 - b.offset + 4]
    edges = [x for b in here for x in (b.x0 - b.offset, b.x1 - b.offset)]
    rows = [row for b in here for row in (*(b.rows or ()), b.body_top, b.body_bottom)]
    on_row = box[3] - box[1] <= 18 and any(abs(cy - row) <= 3 for row in rows)
    junction = (box[3] - box[1] <= 80 or box[2] - box[0] <= 24) and any(box[1] < row < box[3] for row in rows) \
        and any(box[0] - 8 <= x <= box[2] + 8 for x in edges)
    crossed = sum(1 for x in set(edges) if box[0] + 4 < x < box[2] - 4)
    junction = junction or (crossed and any(box[1] + 4 < row < box[3] - 4 for row in rows))
    columns = {x for logical in logicals_ for b in logical.bands if b.page == page_['page_number']
               for x in (b.x0 - b.offset, b.x1 - b.offset)}
    across = sum(1 for x in columns if box[0] + 4 < x < box[2] - 4)
    spanning = {x for logical in logicals_ for b in logical.bands if b.page == page_['page_number']
                and b.body_top - 4 <= box[1] and box[3] <= b.body_bottom + 4 for x in (b.x0 - b.offset, b.x1 - b.offset)}
    through = sum(1 for x in spanning if box[0] + 4 < x < box[2] - 4)
    crossing = (box[3] - box[1] <= 24 and crossed) or (box[3] - box[1] <= 50 and crossed >= 2) \
        or (box[3] - box[1] <= 80 and across >= 3) or through >= 2 \
        or (box[3] - box[1] <= 32 and crossed and box[2] - box[0] >= 2 * (box[3] - box[1]))
    beside = box[2] - box[0] <= 14 and any(box[0] - 4 <= x <= box[2] + 4 for x in edges)
    drifted = box[2] - box[0] <= 5 and box[3] - box[1] >= 12 and any(box[0] - 6 <= x <= box[2] + 6 for x in edges)
    alone = box[3] - box[1] <= 18 and not any(
        box[0] - LEFT < o['bbox_pdf_pt'][2] <= box[0] + 2 and o['bbox_pdf_pt'][1] < cy < o['bbox_pdf_pt'][3]
        for region in page_.get('regions', []) for o in region.get('observations', [])
        if not o.get('parent_id') and o.get('bbox_pdf_pt'))
    along = box[3] - box[1] >= 60 and box[3] - box[1] >= 3 * (box[2] - box[0]) and crossed
    if on_row or junction or crossing or beside or drifted or along or alone:
        return True
    if any(b.page == page_['page_number'] and b.x0 - b.offset < cx < b.x1 - b.offset
           and box[1] < b.body_top and cy < b.body_top + 10 for logical in logicals_ for b in logical.bands):
        return True
    return any(
        abs((o['bbox_pdf_pt'][1] + o['bbox_pdf_pt'][3]) / 2 - cy) <= 4 and max(o['bbox_pdf_pt'][0] - box[2], box[0] - o['bbox_pdf_pt'][2]) < 30
        and not re.search(r'[0-9０-９]', o['raw_text']) and re.search(r'[一-龥ぁ-んァ-ン]', o['raw_text'])
        for region in page_.get('regions', []) for o in region.get('observations', [])
        if not o.get('parent_id') and o.get('bbox_pdf_pt') and any(
            b.kind == 'amount' and b.x0 - b.offset < (o['bbox_pdf_pt'][0] + o['bbox_pdf_pt'][2]) / 2 < b.x1 - b.offset
            and all(c in ''.join(b.header) for c in re.findall(r'[一-龥ぁ-んァ-ン]', o['raw_text']))
            for b in here))
