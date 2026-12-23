import json
import unittest

from ingestion.project.run import ocr_page_texts


def observation(*lines, number=1):
    return {'page_number': number, 'displayed_pdf_size_pt': [600, 800], 'regions': [{'observations': [
        {'id': f'{number}-{i}', 'kind': 'region', 'raw_text': text, 'bbox_pdf_pt': list(box)} for i, (text, box) in enumerate(lines)]}]}


def texts(*pages):
    return ocr_page_texts(json.dumps({'pages': list(pages)}).encode())


class OcrPageTextTest(unittest.TestCase):
    def test_重なった箱の継ぎ目で字を繰り返さず_離れた同じ字は残す(self):
        self.assertEqual(texts(observation(('方向性1と2に基づき', (50, 100, 150, 110)), ('に基づき、点検する', (120, 100, 220, 110)))), ['方向性1と2に基づき、点検する'])
        self.assertEqual(texts(observation(('支援体制の', (50, 100, 100, 110)), ('本制の強化', (80, 100, 130, 110)))), ['支援体制の強化'])
        self.assertEqual(texts(observation(('1.1%', (50, 100, 70, 110)), ('1.1%', (100, 100, 120, 110))))[0].split(), ['1.1%', '1.1%'])

    def test_頁の番号が続いていない観測は止める(self):
        with self.assertRaises(ValueError):
            texts(observation(('a', (50, 100, 60, 110)), number=2))


if __name__ == '__main__':
    unittest.main()
