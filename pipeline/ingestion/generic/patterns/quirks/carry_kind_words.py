SCOPE = 'document'
OPTIONS = {'const': True}

KINDS = {'明許': '繰越明許費', '繰越明許': '繰越明許費', '繰越明許費': '繰越明許費',
         '事故': '事故繰越し', '事故繰越': '事故繰越し', '事故繰越し': '事故繰越し',
         '逓次': '継続費逓次繰越', '逓次繰越': '継続費逓次繰越', '継続費逓次繰越': '継続費逓次繰越'}


def heading(header: tuple[str, ...], word: str) -> str | None:
    kind = KINDS.get(word)
    return '／'.join(header[:-1] + (kind,)) if kind else None
