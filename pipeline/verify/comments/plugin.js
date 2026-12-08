const DIRECTIVE = /^\s*oxlint-(?:disable|enable)\b/

const allowed = (comment) =>
  comment.type === 'Shebang' || DIRECTIVE.test(comment.value)

const lineStart = (text, at) => text.lastIndexOf('\n', at - 1) + 1

const lineEnd = (text, at) => {
  const end = text.indexOf('\n', at)
  return end === -1 ? text.length : end + 1
}

const blank = (line) => line.trim() === ''

const removal = (text, containers, range) => {
  const container = containers.find(([start, end]) => start < range[0] && range[1] < end)
  const [start, end] = container ?? range
  const from = lineStart(text, start)
  const to = lineEnd(text, end)
  if (!blank(text.slice(from, start)) || !blank(text.slice(end, to)))
    return [start - /[ \t]*$/.exec(text.slice(0, start))[0].length, end]
  const previous = text.slice(lineStart(text, from - 1), from)
  const next = text.slice(to, lineEnd(text, to))
  const opensBlock = from === 0 || /[{([]\s*$/.test(previous)
  const closesBlock = to === text.length || /^\s*[})\]]/.test(next)
  if (blank(next) && (blank(previous) || opensBlock)) return [from, lineEnd(text, to)]
  if (blank(previous) && closesBlock && from > 0) return [lineStart(text, from - 1), to]
  return [from, to]
}

const groups = (text, comments) => {
  const merged = []
  for (const comment of comments) {
    const last = merged.at(-1)
    if (last && blank(text.slice(last.range[1], comment.range[0])) && text.slice(last.range[1], comment.range[0]).split('\n').length === 2) {
      last.range = [last.range[0], comment.range[1]]
      continue
    }
    merged.push({ loc: comment.loc, range: [...comment.range] })
  }
  return merged
}

export default {
  meta: { name: 'comments' },
  rules: {
    prose: {
      meta: { fixable: 'code' },
      create(context) {
        const containers = []
        return {
          JSXExpressionContainer(node) {
            if (node.expression.type === 'JSXEmptyExpression') containers.push(node.range)
          },
          'Program:exit'() {
            const text = context.sourceCode.text
            const prose = context.sourceCode.getAllComments().filter((comment) => !allowed(comment))
            for (const { loc, range } of groups(text, prose))
              context.report({
                loc,
                message: 'コメントを書かない。名前・型・構造で伝え、理由は PR 本文と commit message に残す',
                fix: (fixer) => fixer.removeRange(removal(text, containers, range)),
              })
          },
        }
      },
    },
  },
}
