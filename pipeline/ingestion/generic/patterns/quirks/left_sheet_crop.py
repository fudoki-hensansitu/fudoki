SCOPE = 'document'
OPTIONS = {'const': True}


def sheet_of(number: int, boxes: dict) -> int:
    before = boxes.get(number - 1)
    return number - 1 if before is not None and before[2] == boxes[number][0] and before[0] < boxes[number][0] else number
