"""歳出の科目名の末尾と、ほかで見ない名前の警告。止めずに PR のコメントに出す。

home#171 の候補 9（歳出の科目名が「費」「金」「債」などで終わらなければ警告する）と、
Lead のお願い（「ほかで見ない名前」と「印字から落ちた文字」の一覧を、頁と行を付けて
PR のコメントに出す）のうち、名前の 2 つをここに置く。印字から落ちた文字は
`fiscal/conservation.py` が書く `.text-conservation.json` から読む
（`serving/published_diff.py` が PR のコメントに載せる）。

新しい検査は最初は警告で入れ、CI で全部の自治体に当てて誤検知の数を測ってから、
止める検査にする（home#171）。この module の関数は表を作らない純粋な関数で、
判定だけを返す。末尾の集合は、公開中の名前の実測で確かめてから足すこと。
"""
from __future__ import annotations

# 歳出の款・項の名前の末尾。費・金・債は home#171 の候補 9 のとおり。
# 子は公債費の項「利子」、等は国保の款「後期高齢者支援金等」「前期高齢者納付金等」。
# どちらも管理 JSON の name_corrections に実在する（2026-12-26 に確かめた）。
SUFFIX_ENDINGS = ('費', '金', '債', '子', '等')

# 科目の段。dbt の subject_level と同じ値。
KAN_KOU = ('kan', 'kou')


def _key(row: dict) -> tuple:
    return (row.get('jurisdiction_code') or '', row.get('fiscal_year') or 0,
            row.get('document_kind') or '', row.get('direction') or '',
            row.get('account_name') or '', row.get('source_page') or 0,
            row.get('source_line') or 0, row.get('name') or '')


def suffix_warnings(rows: list[dict]) -> list[dict]:
    """歳出の科目（款・項）で、名前が費・金・債・子・等で終わらないものを返す。

    rows は `serving/published_diff.py` の `after_lines` の行
    （direction / line / level / name / source_page / source_line を持つ）。
    切れた名前（#1431 の「特別支援学」など）を拾う。目や事業の名前は、
    「○○事業」のように費で終わらないものが普通にあるので見ない。
    """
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
    """ほかで見ない名前を返す。before_names は公開中の表の名前の集合。

    その自治体のほかの年度にも、ほかの自治体にも無い名前が対象。初めて取り込む
    自治体は見慣れない名前が多く出るので、数が多ければ拾う条件を絞る。
    同じ資料の取り込み直しでは、公開中の同じ名前が before にあるので拾わない。
    """
    known = {name for name in before_names if name}
    found = []
    for row in after:
        name = (row.get('name') or '').strip()
        if not name or name in known:
            continue
        found.append(dict(row, name=name))
    return sorted(found, key=_key)
