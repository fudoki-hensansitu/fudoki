from collections import Counter

SCOPE = 'document'
OPTIONS = {'const': True}


def declared(header: tuple, columns: dict) -> dict | None:
    joined = ''.join(header)
    setting = next((v for k, v in columns.items() if joined and k.replace('／', '') == joined), None)
    if setting is None and header:
        read = Counter(joined)
        found = [v for k, v in columns.items() if not read - Counter(k.replace('／', ''))]
        setting = found[0] if found and all(v == found[0] for v in found) else None
    return setting
