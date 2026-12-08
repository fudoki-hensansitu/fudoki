SCOPE = 'document'
OPTIONS = {'const': True}


def same_row(logical, previous, item, cell) -> bool:
    edge = max(b.x1 for b in previous.group.bands)
    y = (previous.y0 + previous.y1) / 2
    beside = [b for b in logical.bands if b.kind == 'amount' and b.x0 >= edge - 3 and b.body_top < y < b.body_bottom]
    if not beside:
        return True
    band = min(beside, key=lambda b: b.x0)
    return cell(band, y) == cell(band, (item.y0 + item.y1) / 2)
