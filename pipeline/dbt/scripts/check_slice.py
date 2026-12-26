"""Read-only slice checks."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import duckdb

EXPECTED = {'131041': (141, 187801267640), '131156': (102, 260972903444), '132021': (102, 93876812014)}


def check(warehouse: Path) -> dict:
    with duckdb.connect(str(warehouse), read_only=True) as con:
        actual = {j: (n, amount) for j, n, amount in con.execute(
            "select jurisdiction_code,count(*),sum(amount_yen) from (select * from int_fiscal__expenditure_nodes where document_kind = 'settlement') where fiscal_year=2025 and account_name='一般会計' and is_subject and node_kind='目' group by 1").fetchall()}
        slice_actual = {j: actual.get(j) for j in EXPECTED}
        if slice_actual != EXPECTED:
            raise ValueError(f'Slice expectations differ: {slice_actual}')
        output = {'mokus': sum(n for n, _ in actual.values()), 'total_yen': sum(a for _, a in actual.values()), 'jurisdictions': actual}
        output['leaf_totals'] = con.execute("select jurisdiction_code,axis,count(*),sum(amount_yen) from (select * from int_fiscal__expenditure_nodes where document_kind = 'settlement') where is_leaf group by 1,2 order by 1,2").fetchall()
        ids = con.execute("select node_id,parent_node_id from (select * from int_fiscal__expenditure_nodes where document_kind = 'settlement') order by node_id").fetchall()
        output['node_count'] = len(ids)
        output['node_id_digest'] = hashlib.sha256(json.dumps(ids).encode()).hexdigest()
        return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--warehouse', type=Path, default=Path(__file__).resolve().parents[2] / '.build/warehouse.duckdb')
    args = parser.parse_args()
    print(json.dumps(check(args.warehouse), ensure_ascii=False))


if __name__ == '__main__':
    main()
