from __future__ import annotations

SUFFIX_ENDINGS = ('費', '金', '債', '子', '等')

KAN_KOU = ('kan', 'kou')


def _key(row: dict) -> tuple:
    return (row.get('jurisdiction_code') or '', row.get('fiscal_year') or 0,
            row.get('document_kind') or '', row.get('direction') or '',
            row.get('account_name') or '', row.get('source_page') or 0,
            row.get('source_line') or 0, row.get('name') or '')


def suffix_warnings(rows: list[dict]) -> list[dict]:
    found = []
    for row in rows:
        if row.get('direction') != '歳出' or row.get('line') != '科目' or row.get('level') not in KAN_KOU:
            continue
        name = (row.get('name') or '').strip()
        if not name or name.endswith(SUFFIX_ENDINGS):
            continue
        found.append(dict(row, name=name))
    return sorted(found, key=_key)


def unseen_names(after: list[dict], before_names: set[str]) -> list[dict]:
    known = {name for name in before_names if name}
    found = []
    for row in after:
        name = (row.get('name') or '').strip()
        if not name or name in known:
            continue
        found.append(dict(row, name=name))
    return sorted(found, key=_key)
