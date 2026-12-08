import csv
import re
from functools import cache
from pathlib import Path

SCOPE = 'axis'
OPTIONS = {'const': True}

FINGERPRINT_RESOURCES = ['dbt/seeds/fiscal/setsu_master.csv', 'dbt/seeds/fiscal/setsu_name_variants.csv']
MASTER, VARIANTS = (Path(__file__).resolve().parents[4] / path for path in FINGERPRINT_RESOURCES)


@cache
def _legal() -> dict[str, int]:
    with MASTER.open(encoding='utf-8') as f:
        legal = {row['label']: int(row['code']) for row in csv.DictReader(f) if not row['valid_to_fiscal_year']}
    bare = {_strip(label): code for label, code in legal.items()}
    with VARIANTS.open(encoding='utf-8') as f:
        return {**legal, **{row['variant']: bare[_strip(row['canonical'])] for row in csv.DictReader(f)
                            if _strip(row['canonical']) in bare}}


def _strip(name: str) -> str:
    return re.sub(r'[^一-龥ぁ-んァ-ヶ]', '', name)


def number(code: str, name: str) -> str:
    stripped = _strip(name)
    legal = {n for label, n in _legal().items()
             if stripped and (_strip(label).startswith(stripped) or stripped.startswith(_strip(label)))}
    if len(code) < 2 or len(legal) != 1 or int(code) in legal:
        return code
    wanted = legal.pop()
    return next((code[cut:] for cut in range(1, len(code)) if int(code[cut:]) == wanted), code)
