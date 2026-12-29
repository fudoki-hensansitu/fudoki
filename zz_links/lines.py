import json, os, subprocess, sys
from pathlib import Path
import duckdb
ROOT = Path(__file__).resolve().parents[1] / 'pipeline'
sys.path[:0] = [str(ROOT), str(ROOT / 'dbt/scripts')]
import prepare
from ingestion.project import run as project

def main():
    out, codes = Path(sys.argv[1]).resolve(), sys.argv[2:]
    project.load = lambda **k: {name: [] for name in project.SCHEMAS}
    out.mkdir(parents=True, exist_ok=True)
    warehouse = out / 'warehouse.duckdb'
    warehouse.unlink(missing_ok=True)
    from ingestion.fiscal import tables
    whole = prepare.fiscal_inputs.declarations
    def available():
        declared, seen, found = whole(), {}, []
        for source in declared:
            if source['name'] not in ('fiscal_pdf', 'fiscal_csv'): continue
            kept = []
            for t in source['tables']:
                spec = t['meta']
                if spec['jurisdiction'] not in codes or spec['direction'] != 'expenditure': continue
                key = prepare.document_key(spec)
                if key not in seen:
                    try: prepare.load_document({}, spec, remote=True); seen[key] = True
                    except tables.Missing: seen[key] = False; print('missing', *key)
                if seen[key]: kept.append(t)
            source['tables'] = kept
        return declared
    prepare.fiscal_inputs.declarations = available
    prepare.prepare(warehouse, remote=True, jurisdictions=set(codes))
    done = subprocess.run(['dbt', 'build', '--exclude-resource-type', 'test', '--exclude-resource-type', 'unit_test', '--project-dir', str(prepare.DBT), '--profiles-dir', str(prepare.DBT),
        '--target-path', str(out / 'dbt'), '--log-path', str(out / 'logs'), '--select', '+int_project__lines',
        '--vars', json.dumps({'only_jurisdictions': sorted(codes)})], cwd=prepare.DBT,
        env={**os.environ, 'FUDOKI_BUILD_DIR': str(out)}, capture_output=True, text=True)
    if done.returncode:
        print(done.stdout[-3000:]); sys.exit(1)
    with duckdb.connect(str(warehouse), read_only=True) as con:
        schema = con.execute("select table_schema from information_schema.tables where table_name='int_project__lines'").fetchone()[0]
        con.execute(f"copy (select * from {schema}.int_project__lines) to '{out}.parquet' (format parquet)")
        print(out.name, con.execute(f'select count(*), count(distinct jurisdiction_code) from {schema}.int_project__lines').fetchone())

if __name__ == '__main__':
    main()
