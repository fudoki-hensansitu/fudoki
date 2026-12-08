from ingestion.generic import layout

SUBJECT = '款項目'
EXPLANATION = '説明'


def _subject(logical: layout.Logical) -> bool:
    return any(band.header and band.header[-1] == SUBJECT for band in logical.bands)


def read(pages, **options):
    result = []
    for logical in layout.logical_pages(pages, **options):
        amounts = [b for b in logical.bands if b.kind == 'amount' and b.header[:1] == ('節',)]
        for band in logical.bands:
            if (amounts and band.kind == 'label' and band.header != (EXPLANATION,)
                    and any(band.x0 >= a.x1 - 1 and band.offset == a.offset for a in amounts)):
                band.header = (EXPLANATION,)
                setting = (options.get('columns') or {}).get(EXPLANATION) or {}
                if setting.get('excluded'):
                    band.excluded, band.kind = setting['excluded'], None
        previous = result[-1] if result else None
        if (previous is not None and len(previous.pages) == 1 and len(logical.pages) == 1 and _subject(previous)
                and not _subject(logical) and logical.pages[0] == previous.pages[0] + 1):
            offset = max(b.x1 for b in previous.bands) + 10 - min(b.x0 for b in logical.bands)
            for band in logical.bands:
                band.x0 += offset; band.x1 += offset; band.offset = offset
                band.spans = [(a + offset, b + offset, t) for a, b, t in band.spans]
                for word in band.words:
                    word.x0 += offset; word.x1 += offset; word.offset = offset
            previous.pages.extend(logical.pages)
            previous.bands.extend(logical.bands)
            previous.unit = previous.unit or logical.unit
            previous.outside.extend(logical.outside)
            previous.foot.update(logical.foot)
            previous.ocr = previous.ocr or logical.ocr
            previous.column_units.update(logical.column_units)
            continue
        logical.level_titles = []
        result.append(logical)
    return result
