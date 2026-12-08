from ingestion.generic.layout import normalize, text

SCOPE = 'axis'
OPTIONS = {'const': True}


def closes(previous) -> bool:
    return bool(previous.lines) and normalize(text(previous.lines[-1]))[-1:] in (')', '）')
