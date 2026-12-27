import unittest

from ingestion.generic.notes import annotation_keyword, kind_of


class AnnotationKeywordTest(unittest.TestCase):
    def test_a_business_name_starting_with_a_keyword_is_not_a_note(self):
        self.assertIsNone(kind_of('還付未済額納付金'))
        self.assertIsNone(annotation_keyword('還付未済額納付金'))
        self.assertIsNone(kind_of('繰越明許費郵便料'))

    def test_a_keyword_inside_a_business_name_still_reads_as_the_kind(self):
        self.assertEqual(kind_of('補充用消火器購入、薬剤詰替等'), '充用')

    def test_a_note_label_with_a_carryover_qualifier_reads_as_the_kind(self):
        self.assertEqual(kind_of('不用額中繰越明許費繰越分（14節）'), '繰越額')
        self.assertEqual(kind_of('不用額中事故繰越し繰越分'), '繰越額')
        self.assertEqual(kind_of('不用額中継続費逓次繰越分（12節）'), '繰越額')

    def test_a_note_label_that_is_the_keyword_reads_as_the_kind(self):
        self.assertEqual(kind_of('還付未済額'), '未還付分')

    def test_a_note_label_ending_with_a_keyword_reads_as_the_kind(self):
        self.assertEqual(kind_of('収入済額中未還付分'), '未還付分')
        self.assertEqual(kind_of('負担金、補助及び交付金より流用'), '流用')

    def test_a_note_label_with_a_trailing_department_reads_as_the_kind(self):
        self.assertEqual(kind_of('還付未済額【国保医療年金課】'), '未還付分')

    def test_a_note_label_that_qualifies_the_keyword_reads_as_the_kind(self):
        self.assertEqual(kind_of('不用額のうち繰越明許分'), '不用額')
        self.assertEqual(kind_of('不用額のうち事故繰越し分'), '繰越額')
        self.assertEqual(kind_of('不用額 考'), '不用額')
        self.assertEqual(kind_of('第18節へ同項第1目第18節から流用増'), '流用')
        self.assertEqual(kind_of('第18節から同項第1目第18節へ流用減'), '流用')
        self.assertEqual(kind_of('流用増減費'), '流用')
        self.assertEqual(kind_of('予備費充用額'), '充用')


if __name__ == '__main__':
    unittest.main()
