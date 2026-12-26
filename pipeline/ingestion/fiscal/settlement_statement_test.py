import unittest

from ingestion.fiscal.layouts.settlement_statement.statement import Box, Builder, Column, Line, remark_line


class RemarkNameTest(unittest.TestCase):
    def names(self, *rows: tuple[float, str, str]) -> list[tuple[str | None, str, str | None]]:
        builder = Builder('t')
        target = builder.node(None, '科目', 3, '目', '1', '保健衛生総務費', Line([Box('s', 1, '', 0, 0, 1, 1)]), 1, reuse=False)
        builder.context[2] = target
        for index, (x, name, amount) in enumerate(rows):
            y = 100.0 + 10 * index
            boxes = [Box(f'n{index}', 1, name, x, y, 744.0, y + 7)]
            if amount:
                boxes.append(Box(f'a{index}', 1, amount, 790.0, y, 828.0, y + 7))
            remark_line(builder, Column(660.0, 830.0, 'remarks'), Line(boxes), [10.0, 21.0, 42.0], [], 1)
        return [(node.code, node.name, node.amounts['備考'][0] if '備考' in node.amounts else None)
                for node in builder.nodes[1:]]

    def test_a_numbered_name_printed_on_three_lines_is_one_name(self):
        self.assertEqual(self.names((670.0, '15小金井教育プラン学校', ''), (681.0, '施策推進事業に要', ''),
                                    (681.0, 'する経費(指導室)', '2,612,900'), (702.0, '講師謝礼', '484,900')),
                         [('15', '小金井教育プラン学校施策推進事業に要する経費(指導室)', '2,612,900'),
                          (None, '講師謝礼', '484,900')])

    def test_a_row_under_a_priced_name_stays_its_own(self):
        self.assertEqual(self.names((670.0, '34返還金・還付金', '9,763,121'), (677.0, '(1)地域福祉課関係経費', '8,983,911')),
                         [('34', '返還金・還付金', '9,763,121'), (None, '(1)地域福祉課関係経費', '8,983,911')])


if __name__ == '__main__':
    unittest.main()
