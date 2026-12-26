import tempfile
import unittest
from pathlib import Path

import duckdb

from serving import contract, published_diff

TYPES = {'string': 'varchar', 'integer': 'bigint', 'boolean': 'boolean', 'number': 'double'}


class PublishedDiffTest(unittest.TestCase):

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.tables = contract.load()
        self.snapshot, self.warehouse = Path(directory.name) / 'snapshot.duckdb', Path(directory.name) / 'warehouse.duckdb'
        for path in (self.snapshot, self.warehouse):
            self.build(path)

    def build(self, path: Path) -> None:
        con = duckdb.connect(str(path))
        for name, spec in self.tables.items():
            con.execute(f'create table "{name}" ({", ".join(f"{c["name"]} {TYPES[c["type"]]}" for c in spec["columns"])})')
        for code, name in (('132195', '狛江市'), ('131024', '中央区')):
            con.execute('insert into jurisdiction (jurisdiction_code, name) values (?, ?)', [code, name])
            con.execute('insert into expenditure (expenditure_id, jurisdiction_code, fiscal_year, document_kind, account_name, total_yen) '
                        "values (?, ?, 2024, 'settlement', '一般会計', 300)", [f'e-{code}', code])
            for i, (line, amount) in enumerate((('議会費', 100), ('総務費', 200))):
                self.subject(con, f's{i}-{code}', code, line, amount, i)
        con.close()

    def subject(self, con, key: str, code: str, name: str, amount: int, row: int) -> None:
        con.execute('insert into expenditure_subject (subject_id, expenditure_id, name, amount_yen, origin_id) values (?, ?, ?, ?, ?)',
                    [key, f'e-{code}', name, amount, f'o-{code}'])
        con.execute('insert into expenditure_location (line_id, origin_id, source_page, source_x0, source_y0) values (?, ?, 1, 0, ?)',
                    [key, f'o-{code}', row])

    def change(self, *statements: str) -> None:
        con = duckdb.connect(str(self.warehouse))
        for statement in statements:
            con.execute(statement)
        con.close()

    def report(self, *jurisdictions: str, priority: tuple[str, ...] = ()) -> str:
        return published_diff.report([self.warehouse], self.snapshot, jurisdictions, priority)

    def test_same_contents_report_nothing(self):
        self.assertIn('差は無い', self.report())

    def test_changed_amount_and_total(self):
        self.change("update expenditure_subject set amount_yen = 250 where subject_id = 's1-132195'",
                    "update expenditure set total_yen = 350 where expenditure_id = 'e-132195'")
        report = self.report()
        self.assertIn('合計額が変わる資料 **1**・金額 **1** 行・名前 **0** 行', report)
        self.assertIn('| 狛江市 | 2024年度 決算 歳出 一般会計 | 300円 → 350円 | 1 |', report)
        self.assertIn('| 科目 | 総務費 | 200円 → 250円 |', report)
        self.assertNotIn('中央区', report)

    def test_renamed_line_is_paired_by_its_place_in_the_original(self):
        self.change("update expenditure_subject set subject_id = 'new', name = '総務管理費' where subject_id = 's1-132195'",
                    "update expenditure_location set line_id = 'new' where line_id = 's1-132195'")
        report = self.report()
        self.assertIn('名前 **1** 行・その他 **0** 行・増える **0** 行・消える **0** 行', report)
        self.assertIn('| 科目 | 総務費 → 総務管理費 | 200円 |', report)

    def test_renamed_line_whose_amount_also_changed_counts_as_amount(self):
        self.change("update expenditure_subject set subject_id = 'new', name = '総務管理費', amount_yen = 201 where subject_id = 's1-132195'",
                    "update expenditure_location set line_id = 'new' where line_id = 's1-132195'")
        self.assertIn('| 科目 | 総務費 → 総務管理費 | 200円 → 201円 |', self.report())

    def test_added_and_removed_lines(self):
        self.change("delete from expenditure_subject where subject_id = 's0-132195'",
                    "insert into expenditure_subject (subject_id, expenditure_id, name, amount_yen) values ('x', 'e-132195', '予備費', 5)")
        report = self.report()
        self.assertIn('増える **1** 行・消える **1** 行', report)
        self.assertIn('| 科目 | 予備費 | 5円 |', report)
        self.assertIn('| 科目 | 議会費 | 100円 |', report)

    def test_only_the_built_jurisdictions_are_compared(self):
        self.change("delete from expenditure_subject where subject_id like '%-131024'",
                    "delete from expenditure where jurisdiction_code = '131024'")
        self.assertIn('差は無い', self.report('132195'))
        self.assertIn('消える **2** 行', self.report('131024'))

    def test_reshaped_table_is_named(self):
        self.change('alter table expenditure_setsu add column extra varchar')
        con = duckdb.connect(str(self.snapshot))
        con.execute('alter table expenditure_setsu drop column name')
        con.close()
        self.assertIn('写しと列が違う表: `expenditure_setsu`', self.report())

    def test_column_the_comparison_reads_is_missing_from_the_snapshot(self):
        con = duckdb.connect(str(self.snapshot))
        con.execute('alter table expenditure_subject drop column amount_yen')
        con.close()
        self.assertIn('行を比べられなかった: `expenditure_subject`', self.report())

    def test_older_snapshot_without_a_parent_column_or_a_table_is_reported(self):
        for statement in ('alter table expenditure drop column jurisdiction_code', 'alter table evaluation_sheet drop column jurisdiction_code',
                          'drop table revenue_subject'):
            self.snapshot.unlink()
            self.build(self.snapshot)
            con = duckdb.connect(str(self.snapshot))
            con.execute(statement)
            con.close()
            for jurisdictions in ((), ('132195',)):
                with self.subTest(statement=statement, jurisdictions=jurisdictions):
                    self.assertIn('行を比べられなかった', self.report(*jurisdictions))

    def test_evaluation_sheet_amounts(self):
        for path, budget in ((self.snapshot, 10), (self.warehouse, 20)):
            con = duckdb.connect(str(path))
            con.execute("insert into evaluation_sheet (sheet_id, jurisdiction_code, fiscal_year, origin_id, page, name, budget_yen, settled_yen) "
                        "values ('v', '132195', 2024, 'o', 3, '図書館の運営', ?, 7)", [budget])
            con.close()
        report = self.report()
        self.assertIn('| 狛江市 | 2024年度 事業評価 | シートの予算額 | 図書館の運営 | 10円 → 20円 |', report)
        self.assertNotIn('シートの決算額', report)

    def test_cut_subject_name_is_listed_as_a_suffix_warning(self):
        self.change("update expenditure_subject set name = '特別支援学', level = 'kou' where subject_id = 's1-132195'")
        report = self.report()
        self.assertIn('末尾の警告 **1** 行', report)
        self.assertIn('特別支援学', report)
        self.assertIn('1頁', report)

    def test_priority_jurisdiction_warnings_come_first(self):
        self.change("update expenditure_subject set name = '特別支援学', level = 'kou' where subject_id = 's1-132195'",
                    "update expenditure_subject set name = '特別支援学', level = 'kou' where subject_id = 's1-131024'")
        plain_report = self.report()
        section = plain_report[plain_report.index('### 怪しい行'):]
        self.assertLess(section.index('| 中央区 |'), section.index('| 狛江市 |'))
        priority_report = self.report(priority=('132195',))
        section = priority_report[priority_report.index('### 怪しい行'):]
        self.assertLess(section.index('| 狛江市 |'), section.index('| 中央区 |'))

    def test_new_name_seen_nowhere_is_listed(self):
        self.change("insert into expenditure_subject (subject_id, expenditure_id, name, amount_yen, origin_id, level) "
                    "values ('x', 'e-132195', '七ンター運営費', 5, 'o-132195', 'moku')",
                    "insert into expenditure_location (line_id, origin_id, source_page, source_x0, source_y0) "
                    "values ('x', 'o-132195', 2, 0, 1)")
        report = self.report()
        self.assertIn('ほかで見ない名前 **1** 行', report)
        self.assertIn('七ンター運営費', report)
        self.assertIn('2頁', report)

    def sidecar(self, tables, code, texts, dropped):
        import json
        set_dir = tables / code / '2024' / 'settlement' / 'expenditure-0123456789abcdef0123456789abcdef'
        set_dir.mkdir(parents=True)
        (set_dir / 't1.text-conservation.json').write_text(json.dumps(
            {'totals': {'dropped': dropped, 'invented': 0},
             'dropped_examples': [{'page': 5, 'y': 100.5 + index, 'text': text, 'kinds': []}
                                  for index, text in enumerate(texts)]}), encoding='utf-8')
        (set_dir / 'tables.json').write_text(json.dumps(
            [{'table_id': 't1', 'account': '一般会計'}]), encoding='utf-8')

    def test_dropped_characters_from_the_sidecar_are_listed(self):
        from unittest import mock
        tables = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__('shutil').rmtree(tables, ignore_errors=True))
        self.sidecar(tables, '132195', ['○○事業費'], 3)
        self.change("update expenditure_subject set amount_yen = 250 where subject_id = 's1-132195'")
        with mock.patch.object(published_diff, 'TABLES_DIR', tables):
            report = self.report('132195')
        self.assertIn('印字から落ちた文字 **3** 文字', report)
        self.assertIn('○○事業費', report)
        self.assertIn('5頁', report)

    def test_dropped_total_counts_characters_beyond_the_example_limit(self):
        from unittest import mock
        tables = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__('shutil').rmtree(tables, ignore_errors=True))
        self.sidecar(tables, '132195', ['○○事業費'], 100)
        self.change("update expenditure_subject set amount_yen = 250 where subject_id = 's1-132195'")
        with mock.patch.object(published_diff, 'TABLES_DIR', tables):
            report = self.report('132195')
        self.assertIn('印字から落ちた文字 **100** 文字', report)
        self.assertIn('○○事業費', report)

    def test_dropped_characters_from_an_unchanged_document_are_not_listed(self):
        from unittest import mock
        tables = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__('shutil').rmtree(tables, ignore_errors=True))
        self.sidecar(tables, '132195', ['○○事業費'], 3)
        self.sidecar(tables, '131024', ['△△事業費'], 5)
        self.change("update expenditure_subject set amount_yen = 250 where subject_id = 's1-132195'")
        with mock.patch.object(published_diff, 'TABLES_DIR', tables):
            report = self.report()
        self.assertIn('印字から落ちた文字 **3** 文字', report)
        self.assertIn('○○事業費', report)
        self.assertNotIn('△△事業費', report)

    def test_heading_labels_are_not_listed_as_dropped_characters(self):
        from unittest import mock
        tables = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__('shutil').rmtree(tables, ignore_errors=True))
        self.sidecar(tables, '132195', ['計', '歳出合計', '特定財源の内訳', '○○事業費'], 17)
        self.change("update expenditure_subject set amount_yen = 250 where subject_id = 's1-132195'")
        with mock.patch.object(published_diff, 'TABLES_DIR', tables):
            report = self.report('132195')
        self.assertIn('印字から落ちた文字 **5** 文字', report)
        self.assertIn('○○事業費', report)
        self.assertNotIn('| 5頁 | 計 |', report)
        self.assertNotIn('| 5頁 | 歳出合計 |', report)
        self.assertNotIn('| 5頁 | 特定財源の内訳 |', report)

    def test_no_warnings_says_so(self):
        self.change("update expenditure_subject set amount_yen = 250 where subject_id = 's1-132195'",
                    "update expenditure set total_yen = 350 where expenditure_id = 'e-132195'")
        import json
        from unittest import mock
        tables = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__('shutil').rmtree(tables, ignore_errors=True))
        with mock.patch.object(published_diff, 'TABLES_DIR', tables):
            report = self.report()
        self.assertIn('怪しい行は無い', report)

    def test_missing_snapshot_is_reported(self):
        self.snapshot.unlink()
        self.assertIn('比べられなかった', self.report())


class CellTest(unittest.TestCase):
    def test_printed_text_cannot_break_the_table_or_mention(self):
        self.assertEqual(published_diff.cell('a|b\n<c> @d'), 'a\\|b \\<c\\> @\u200bd')


if __name__ == '__main__':
    unittest.main()
