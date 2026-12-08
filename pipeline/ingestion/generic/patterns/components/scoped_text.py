import re


def normalize(self, token):
    return self.GLYPH_FIX.get(token, token)


def repair_text(self, value, context=None):
    result = value
    for wrong, right in self.REPAIR_WORDS:
        if wrong in result:
            self.REPAIR_HITS[wrong + '→' + right] = self.REPAIR_HITS.get(wrong + '→' + right, 0) + result.count(wrong)
            result = result.replace(wrong, right)
    for wrong, right in self.REPAIR_CHARS.items():
        if wrong in result:
            self.REPAIR_HITS[wrong + '→' + right] = self.REPAIR_HITS.get(wrong + '→' + right, 0) + result.count(wrong)
            result = result.replace(wrong, right)
    for pattern, replacement, label in self.REPAIR_PATTERNS:
        fixed = re.sub(pattern, replacement, result)
        if fixed != result:
            self.REPAIR_HITS[label] = self.REPAIR_HITS.get(label, 0) + 1
            result = fixed
    if len(result) > 1 and '•' in result:
        result = result.replace('•', '・')
    if '·' in result:
        self.REPAIR_HITS['·→・'] = self.REPAIR_HITS.get('·→・', 0) + result.count('·')
        result = result.replace('·', '・')
    return result


def repair_brackets(self, value, dept_parens=True):
    value = value.replace('［', '【').replace('］', '】')
    value = re.sub(r'【([^【】]*)【', r'【\1', value)
    value = value.replace('誤】', '課】')
    value = re.sub(r'【([^【】（）］]{1,40}?' + self.DEPT_SUFFIX.pattern + r')[l1］）\)、】]',
                   r'【\1】', value)
    value = re.sub(r'【([^【】（）］]{1,40}?' + self.DEPT_SUFFIX.pattern + r')$',
                   r'【\1】', value)
    if dept_parens:
        value = re.sub(r'（([^（）【】］]{1,40}?' + self.DEPT_SUFFIX.pattern + r')[l1］）\)、】]',
                       r'【\1】', value)
        value = re.sub(r'（([^（）【】］]{1,40}?' + self.DEPT_SUFFIX.pattern + r')$',
                       r'【\1】', value)
    value = re.sub(r'(?<=課)，|(?<=局)，|(?<=所)，', '、', value)
    value = re.sub(r'(?<=課)．|(?<=局)．|(?<=所)．', '、', value)
    for wrong, right in self.BRACKET_WORDS:
        value = value.replace(wrong, right)
    value = value.replace('課l', '課】')
    value = value.replace('課1', '課】')
    return value


def repair_width(self, value):
    def widen(match):
        inner = match[1]
        if match[0][0] == '(' or match[0][-1] == ')':
            self.REPAIR_HITS['()→（）'] = self.REPAIR_HITS.get('()→（）', 0) + 1
        widened = inner.translate(self.FULLWIDTH)
        if widened != inner:
            self.REPAIR_HITS['半角→全角'] = self.REPAIR_HITS.get('半角→全角', 0) + 1
        return '（' + widened + '）'

    return re.sub(r'[（(]([^（）()]{0,30}?)[）)]', widen, value)


def repair_name(self, value, dept_parens=True):
    return self.rule('repair_width')(self.rule('repair_brackets')(self.rule('repair_text')(value), dept_parens)) if value else value

FUNCTIONS = {
    'normalize': normalize,
    'repair_brackets': repair_brackets,
    'repair_name': repair_name,
    'repair_text': repair_text,
    'repair_width': repair_width,
}
