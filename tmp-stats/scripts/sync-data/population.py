"""住民基本台帳人口を Queria から読み、web に入れて配る server/population.json を作り直す。

    bun run --cwd apps/web sync-data:population

出典は総務省「住民基本台帳に基づく人口、人口動態及び世帯数」の総計。Queria の
`e_stat.resident_registry.population` を DuckDB で ATTACH して読む（data.queria.io、ログイン不要）。
住基は毎年1月1日時点で7月末に公表されるので、公表のあとに1回流し、差分を PR で出す。
外部のデータを足すときは、同じく scripts/sync-data/<名前>.py と `sync-data:<名前>` にする。
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import duckdb

CATALOG = 'ducklake:https://data.queria.io/e_stat/ducklake.duckdb'
SINCE = '2025-01-01'
OUT = Path(__file__).resolve().parents[2] / 'server' / 'population.json'

QUERY = f"""
select lg_code, strftime(reference_date, '%Y-%m-%d'), population_male, population_female, population_total, households
from e_stat.resident_registry.population
where resident_kind = 'total'
  and area_level in ('prefecture', 'municipality')
  and lg_code is not null
  and reference_date >= date '{SINCE}'
order by lg_code, reference_date
"""


def read() -> list[tuple[str, str, int, int, int, int]]:
    with duckdb.connect() as con:
        con.execute('install ducklake')
        con.execute('load ducklake')
        con.execute(f"attach '{CATALOG}' as e_stat (read_only)")
        rows = con.execute(QUERY).fetchall()
    check(rows)
    return rows


def check(rows: list[tuple]) -> None:
    if not rows:
        raise ValueError('Queria から人口の行が1つも読めませんでした')
    seen = set()
    for code, date, male, female, total, households in rows:
        if not re.fullmatch(r'\d{6}', code) or not re.fullmatch(r'\d{4}-01-01', date):
            raise ValueError(f'自治体コードか基準日の形が違います: {code} {date}')
        if (code, date) in seen:
            raise ValueError(f'同じ自治体・基準日が2行あります: {code} {date}')
        seen.add((code, date))
        if None in (male, female, total, households) or total < male + female or households < 0:
            raise ValueError(f'人数が合いません: {code} {date}')
    for date in sorted({d for _, d, *_ in rows}):
        if len({c for c, d, *_ in rows if d == date and c[2:5] == '000'}) != 47:
            raise ValueError(f'{date} の都道府県が47揃っていません')


def line(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def by_line(rows: dict[str, object]) -> str:
    return '{\n' + ',\n'.join(f'{line(k)}:{line(v)}' for k, v in rows.items()) + '\n}'


def main() -> None:
    rows = read()
    dates = sorted({d for _, d, *_ in rows})
    totals = {(c, d): total for c, d, _, _, total, _ in rows}
    people = {c: [totals.get((c, d)) for d in dates] for c in sorted({c for c, *_ in rows})}
    OUT.write_text(f'{{"dates":{line(dates)},"people":{by_line(people)}}}\n', encoding='utf-8')
    print(json.dumps({'rows': len(rows), 'reference_dates': dates, 'jurisdictions': len(people)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
