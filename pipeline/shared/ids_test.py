import hashlib
import unittest
from pathlib import Path

import duckdb
import jinja2

from shared.ids import content_id, uuid_of

MACROS = Path(__file__).resolve().parents[1] / 'dbt/macros/content_id.sql'


class ContentIdTest(unittest.TestCase):
    def test_dbt_macro_matches_python(self):
        module = jinja2.Environment().from_string(MACROS.read_text()).module
        uuid5, content = getattr(module, 'uuid5'), getattr(module, 'content_id')
        names = [hashlib.sha256(str(i).encode()).hexdigest() for i in range(2000)] + ['日本語']
        with duckdb.connect() as con:
            con.execute('create table t(name varchar)')
            con.executemany('insert into t values (?)', [(n,) for n in names])
            got = dict(con.execute(f'select name, {uuid5("name")} from t').fetchall())
            material = con.execute('select ' + str(content("['a', 'b', '2024']"))).fetchone()[0]
        self.assertEqual(got, {n: uuid_of(n) for n in names})
        self.assertEqual(material, content_id('["a","b","2024"]'))


if __name__ == '__main__':
    unittest.main()
