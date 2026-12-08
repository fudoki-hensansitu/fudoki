def split_boundary_token(self, word):
    if not (word['xMin'] < self.BOUNDARY_X < word['xMax']):
        return [word]
    if not (self.NUMBER.fullmatch(word['text']) or self.BOUNDARY_MARKER.fullmatch(word['text'])):
        return [word]
    span = word['xMax'] - word['xMin']
    per = span / len(word['text'])
    parts = []
    for i, ch in enumerate(word['text']):
        parts.append({**word, 'text': ch, 'frag': True,
                      'xMin': word['xMin'] + i * per,
                      'xMax': word['xMin'] + (i + 1) * per})
    return parts


def split_glued_setsu(self, word):
    if not (self.SETSU_NUM[0] <= word['xMin'] < self.SETSU_NUM[1]):
        return [word]
    match = self.GLUED_SETSU.fullmatch(word['text'])
    if not match:
        return [word]
    number, name = match.groups()
    weights = [0.5 if ch.isascii() else 1.0 for ch in word['text']]
    unit = (word['xMax'] - word['xMin']) / sum(weights)
    cut = word['xMin'] + unit * 0.5 * len(number)
    if cut > self.SETSU_NUM[1]:
        return [word]
    return [{**word, 'text': number, 'xMax': cut}, {**word, 'text': name, 'xMin': max(cut, self.SETSU_NAME[0])}]

FUNCTIONS = {
    'split_boundary_token': split_boundary_token,
    'split_glued_setsu': split_glued_setsu,
}
