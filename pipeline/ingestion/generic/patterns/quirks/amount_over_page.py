SCOPE = 'axis'
OPTIONS = {'const': True}


def page_of(all_items: list, run: list, default):
    page = run[-1].page
    return next((logical for logical, _, _ in all_items
                 if any(glyph.page == page for band in logical.bands for glyph in band.words)), default)
