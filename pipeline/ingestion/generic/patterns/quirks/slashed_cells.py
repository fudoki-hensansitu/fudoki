SCOPE = 'document'
OPTIONS = {'const': True}
SLACK = 3.0
ROW = 18.0


def slashed(box: list, page_: dict, logicals_: list) -> bool:
    if box[3] - box[1] > ROW:
        return False
    return any(b.page == page_['page_number'] and abs(box[0] - (b.x0 - b.offset)) <= SLACK
               and abs(box[2] - (b.x1 - b.offset)) <= SLACK for logical in logicals_ for b in logical.bands)
