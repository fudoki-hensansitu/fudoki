SCOPE = 'document'
OPTIONS = {'const': True}


def beside_name(band, line, bands) -> bool:
    page = line[0].page
    middle = (line[0].y0 + line[0].y1) / 2
    return any(other is not band and other.kind == 'label' and other.header == band.header
               and any(w.page == page and w.y0 <= middle <= w.y1 for w in other.words)
               for other in bands)
