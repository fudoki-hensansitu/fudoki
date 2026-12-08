SCOPE = 'document'
OPTIONS = {'const': True}


def follow(before, title, line) -> None:
    if (before.page == title.page and title.title_depth > before.title_depth
            and abs(title.anchor - before.anchor) < (line[0].y1 - line[0].y0) / 2):
        title.fixed_anchor = before.anchor + .01
