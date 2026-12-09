const UTILITY = String.raw`(?:bg|text|border(?:-[xytrblse])?|ring|ring-offset|inset-ring|fill|stroke|outline|decoration|divide|from|via|to|shadow|inset-shadow|drop-shadow|caret|accent|placeholder)`
const PALETTE = 'slate|gray|zinc|neutral|stone|taupe|mauve|mist|olive|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const TOKEN = String.raw`(?:background|foreground|card|popover|primary|secondary|muted|accent|destructive|border|input|ring|brand|emblem|sidebar|chart|hair|page|paper|night|shu|ai|kincha|sakura)(?:-[a-z0-9-]+)?`
const EDGE_L = String.raw`(?<![\w-])`
const EDGE_R = String.raw`(?![\w-])`
const SPACE = String.raw`-?(?:p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy])`

const SIDE = '(?:-(?:[trblse]|tl|tr|bl|br|ss|se|es|ee))?'
const RADIUS = new RegExp(`${EDGE_L}!?rounded(?:-[a-z0-9]+)*(?:-\\[[^\\]\\s]*\\]|-\\([^)\\s]*\\))?!?(?=[\\s'"\`]|$)`, 'g')
const RADIUS_TOKEN = new RegExp(`^!?rounded${SIDE}-(?:none|sm|lg|2xl|3xl|full)!?$`)

const PATTERNS = {
  'color-literal': {
    pattern: /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/,
    message: '色の値を直に書いている。DESIGN.md の token の名前で塗る',
  },
  'color-palette': {
    pattern: new RegExp(`${EDGE_L}${UTILITY}-(?:(?:${PALETTE})-\\d{2,3}|white|black)(?:/[\\w.\\[\\]]+)?${EDGE_R}`),
    message: 'Tailwind 標準の色名を使っている。DESIGN.md の token の名前で塗る',
  },
  'color-opacity': {
    pattern: new RegExp(`${EDGE_L}${UTILITY}-${TOKEN}/(?:\\d+|\\[[^\\]]+\\])${EDGE_R}`),
    message: 'token に後から透明度を付けている。要る濃さは DESIGN.md の token に足す',
  },
  'space-step': {
    pattern: new RegExp(`${EDGE_L}${SPACE}-(?:\\d+\\.5|\\[-?[\\d.]+(?:px|rem)\\])${EDGE_R}`),
    message: '余白が 4px の格子から外れている。DESIGN.md の余白の段（Tailwind の整数の段）にする',
  },
  'text-size': {
    pattern: new RegExp(`${EDGE_L}text-(?:\\[(?![\\d.]+em\\]|max\\([\\d.]+em,[\\d.]+px\\)\\])[^\\]\\s]+\\]|lg|[2-9]?xl)${EDGE_R}`),
    message: '文字の大きさが DESIGN.md の段から外れている。本文は text-xs・text-sm・text-base、それより大きい文字（見出し・金額）は Title か titleVariants にする（単位を小さく添える em は可）',
  },
  radius: {
    find: (text) => [...text.matchAll(RADIUS)].map((m) => m[0]).find((c) => !RADIUS_TOKEN.test(c)),
    message: '角丸が DESIGN.md の token から外れている。rounded-sm（4px）・rounded-lg（8px）・rounded-2xl（16px、札）・rounded-3xl（24px、シート）・rounded-full（ピル）・rounded-none のどれかにする',
  },
  'font-weight': {
    pattern: new RegExp(`${EDGE_L}font-(?:bold|extrabold|black)${EDGE_R}`),
    message: '太さが 600 を超えている。データの面は 400〜600（DESIGN.md）',
  },
}

const rule = ({ pattern, find = (text) => pattern.exec(text)?.[0], message }) => ({
  create(context) {
    const check = (node, text) => {
      const match = typeof text === 'string' ? find(text) : undefined
      if (match) context.report({ node, message: `${message}: ${match}` })
    }
    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked ?? node.value.raw),
    }
  },
})

const SMALL = new RegExp(`${EDGE_L}text-(?:xs|sm)${EDGE_R}`)
const TABLE = new Set(['Table', 'TableHeader', 'TableBody', 'TableFooter', 'TableRow', 'TableHead', 'TableCell', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'])
const BODY_LEADING = new RegExp(`${EDGE_L}leading-(?:relaxed|loose|\\[1\\.[6-9]\\]|body)${EDGE_R}`)
const strings = (e) => {
  if (!e) return []
  switch (e.type) {
    case 'Literal': return typeof e.value === 'string' ? [e.value] : []
    case 'TemplateLiteral': return e.quasis.map((q) => q.value.cooked ?? q.value.raw)
    case 'JSXExpressionContainer': return strings(e.expression)
    case 'CallExpression': return e.arguments.flatMap(strings)
    case 'ConditionalExpression': return [...strings(e.consequent), ...strings(e.alternate)]
    case 'LogicalExpression': return [...strings(e.left), ...strings(e.right)]
    default: return []
  }
}
const classText = (attr) => strings(attr.value).join(' ') || null
const bodyText = {
  create(context) {
    return {
      JSXOpeningElement(node) {
        const name = node.name.type === 'JSXIdentifier' ? node.name.name : null
        const attr = node.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === 'className')
        const text = attr ? classText(attr) : null
        const small = text ? SMALL.exec(text) : null
        if (!small) return
        if (name && TABLE.has(name)) context.report({ node: attr, message: `表の中身は本文の大きさ（16px）にする。補足・注記の大きさにしない（DESIGN.md）: ${small[0]}` })
        else if (name === 'p' && small[0] === 'text-sm' && BODY_LEADING.test(text)) context.report({ node: attr, message: `本文の行間で組む段落は本文の大きさ（text-base）にする。補足なら行間を本文の段にしない（DESIGN.md）: ${small[0]}` })
      },
    }
  },
}

const BRAND = new RegExp(`${EDGE_L}bg-brand${EDGE_R}`)
const brandSurface = {
  create(context) {
    let seen = 0
    return {
      JSXOpeningElement(node) {
        const attr = node.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === 'className')
        const text = attr ? classText(attr) : null
        if (text && BRAND.test(text) && ++seen > 1) context.report({ node: attr, message: '緑の地（bg-brand）は主張したい面にだけ敷き、1画面に1枚にする（lint はファイルで数える）。中の押せるものは bg-brand-fill、ほかの面は生成り（DESIGN.md）' })
      },
    }
  },
}

const BANG = /[!！]/
const TEXT_ATTRS = new Set(['aria-label', 'aria-description', 'title', 'placeholder', 'alt', 'label'])
const exclamation = {
  create(context) {
    const check = (node, text) => {
      const match = BANG.exec(text)
      if (match) context.report({ node, message: `画面の文言に感嘆符を使わない。静かな帳面の声で書き、強さは中身で出す（DESIGN.md）: ${match[0]}` })
    }
    return {
      JSXText: (node) => check(node, node.value),
      JSXAttribute(node) {
        if (!TEXT_ATTRS.has(node.name.name) || !node.value) return
        for (const text of strings(node.value)) check(node.value, text)
      },
      JSXExpressionContainer(node) {
        if (node.parent.type === 'JSXAttribute') return
        for (const text of strings(node.expression)) check(node, text)
      },
    }
  },
}

export default {
  meta: { name: 'design' },
  rules: { ...Object.fromEntries(Object.entries(PATTERNS).map(([name, spec]) => [name, rule(spec)])), 'body-text': bodyText, 'brand-surface': brandSurface, exclamation },
}
