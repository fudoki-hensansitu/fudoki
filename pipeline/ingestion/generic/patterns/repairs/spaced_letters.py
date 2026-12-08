REACH = 3.0


def letter_neighbor(word, other) -> bool:
    width = word.x1 - word.x0
    return len(other.text) == 1 and (abs(other.x0 - word.x1) < REACH * width or abs(word.x0 - other.x1) < REACH * width)
