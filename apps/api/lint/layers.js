// api の層の境界を見る oxlint の JS plugin（docs/adr/0055-api-layers-per-aggregate.md）。
// src/<集約>/{domain,repository,query,usecase,routes} と src/shared/{domain,repository,usecase,http} の import を、
// path から求めた（集約・shared・root、層）で判定する。import の書き方（./x と ../集約/x）に依らないよう、相対 path を解決してから比べる。
// query は集約の read model（集約をまたぐ読み取り）で、repository と同じ高さ。他の集約の repository を import してよいのは query だけ。
// SQL の文字列に書いた表の名前も見る: 集約・shared の中で、他の集約の表を FROM・JOIN に書けるのは query だけ。
import { readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { parse } from 'yaml'

const AGGREGATES = new Set(['jurisdiction', 'expenditure', 'revenue', 'evaluation', 'project', 'assembly', 'topic'])
/** 下から上への順。routes と shared/http は同じ高さ */
const LEVEL = { domain: 0, repository: 1, query: 1, usecase: 2, routes: 3, http: 3 }
const AGGREGATE_LAYERS = new Set(['domain', 'repository', 'query', 'usecase', 'routes'])
const SHARED_LAYERS = new Set(['domain', 'repository', 'usecase', 'http'])
/** domain が import してよい外部の module（型だけを持つ層にする） */
const DOMAIN_PACKAGES = new Set(['zod'])
/**
 * D1 の表（dbt の yml の meta.d1 を持つ model・seed と、models/d1 の source。ADR 0058）。列の名前（expenditure_id など）を表と取り違えないよう、実在する表だけを見る。
 * yml は shared/repository/columns.ts が import するものと同じものを読む
 */
const COLUMNS_TS = new URL('../src/shared/repository/columns.ts', import.meta.url)
const TABLE_NAMES = new Set(
  [...readFileSync(COLUMNS_TS, 'utf8').matchAll(/^import \w+Yml from '([^']+\.yml)'$/gm)].flatMap(([, path]) => {
    const doc = parse(readFileSync(new URL(path, COLUMNS_TS), 'utf8'))
    return [...(doc.models ?? []), ...(doc.seeds ?? []), ...(doc.sources ?? []).flatMap((s) => s.tables)].filter((n) => n.config?.meta?.d1).map((n) => n.name)
  })
)
/** 表の持ち主の集約。表の名前が集約の名前か「集約_」で始まるものと、ここに挙げたもの。どれでもない表（fiscal_origin など）は shared */
const TABLE_OWNERS = { fiscal_revenue_category: 'revenue', assembly_topic: 'topic', assembly_topic_chunk: 'topic' }
const ownerOf = (table) => (TABLE_NAMES.has(table) ? (TABLE_OWNERS[table] ?? [...AGGREGATES].find((a) => table === a || table.startsWith(`${a}_`)) ?? null) : null)
/** SQL の FROM・JOIN の直後に書いた表の名前（大文字小文字を問わない） */
const TABLE_REF = /\b(?:FROM|JOIN)\s+"?([a-z_][a-z0-9_]*)"?/gi

/** src からの相対 path（拡張子なし）を（集約・shared・root、層）にする */
function place(rel) {
  const parts = rel.split('/')
  if (parts[0] === '..') return { kind: 'outside' }
  if (parts.length === 1) return { kind: 'root', name: parts[0] }
  const layer = parts[1].replace(/\.[^.]+$/, '')
  if (AGGREGATES.has(parts[0])) return AGGREGATE_LAYERS.has(layer) ? { kind: 'aggregate', aggregate: parts[0], layer } : { kind: 'unplaced' }
  if (parts[0] === 'shared') return SHARED_LAYERS.has(layer) ? { kind: 'shared', layer } : { kind: 'unplaced' }
  return { kind: 'root', name: rel }
}

const label = (p) => (p.kind === 'aggregate' ? `${p.aggregate}/${p.layer}` : p.kind === 'shared' ? `shared/${p.layer}` : p.kind)

/** 違反なら理由を返す */
function violation(from, to, spec, pkg) {
  if (from.kind === 'root') return null
  if (to.kind === 'package') {
    if (from.layer === 'domain' && !DOMAIN_PACKAGES.has(pkg)) return `domain は zod と shared/domain だけを import する（${spec}）`
    return null
  }
  if (to.kind === 'outside') return from.kind === 'shared' ? null : `集約の外の相対 import（${spec}）は shared と root からだけにする`
  if (to.kind === 'root') {
    return `集約・shared は root（${spec}）を import しない。共通の部品は shared の層に置く`
  }
  if (to.kind === 'unplaced') return null // 置き場の決まっていないファイルは、そのファイルの lint で出る
  if (from.kind === 'shared' && to.kind === 'aggregate') return `shared は集約（${label(to)}）を import しない`
  if (from.kind === 'aggregate' && to.kind === 'aggregate' && to.aggregate !== from.aggregate) {
    if (to.layer === 'domain') return null
    if (from.layer === 'query' && to.layer === 'repository') return null
    return `集約の間は domain（query からは repository も）だけを import する（${label(from)} → ${label(to)}）`
  }
  if (LEVEL[to.layer] > LEVEL[from.layer]) return `下の層から上の層を import しない（${label(from)} → ${label(to)}）`
  if (from.layer === 'repository' && to.layer === 'query') return `repository は query を import しない。read model は repository の上に組む（${label(from)} → ${label(to)}）`
  if (LEVEL[from.layer] === LEVEL.routes && LEVEL[to.layer] === LEVEL.repository) return `routes は repository・query を直に呼ばず usecase を通す（${label(from)} → ${label(to)}）`
  return null
}

const boundary = {
  create(context) {
    const file = context.filename ?? context.getFilename()
    const src = file.slice(0, file.lastIndexOf(`${sep}src${sep}`) + 5)
    // filename の形が変わって src が見つからないときは、黙って素通りさせずに失敗させる
    if (!file.includes(`${sep}src${sep}`))
      return { Program: (node) => context.report({ node, message: `src の下のファイルとして読めない（${file}）。境界を検査できないので、oxlint が渡す filename の形を確かめる` }) }
    const relOf = (path) => relative(src, path).split(sep).join('/').replace(/\.(?:ts|tsx|js)$/, '')
    const from = place(relOf(file))
    const check = (node, source) => {
      if (!source || typeof source.value !== 'string') return
      const spec = source.value
      const to = spec.startsWith('.') ? place(relOf(resolve(dirname(file), spec.replace(/\?.*$/, '')))) : { kind: 'package' }
      const reason = violation(from, to, spec, spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'))
      if (reason) context.report({ node: source, message: reason })
    }
    /**
     * SQL の文字列に書いた、他の集約の表。FROM・JOIN の直後の名前と、repository の中の表の名前だけの文字列（`const T = 'expenditure'`
     * を置いて `FROM ${T}` と書く形）を見る。名前だけの文字列は、SQL を持たない層では値（`kind: 'project'` など）と区別できないので見ない。
     * 他のファイルから import した表の定数は、import の検査が見る
     */
    const checkSql = (node, text) => {
      if (from.kind === 'root' || from.kind === 'outside' || from.layer === 'query') return
      const tables = [...text.matchAll(TABLE_REF)].map((m) => m[1].toLowerCase())
      if (from.layer === 'repository' && TABLE_NAMES.has(text.trim())) tables.push(text.trim())
      for (const table of tables) {
        const owner = ownerOf(table)
        if (owner && owner !== from.aggregate)
          context.report({ node, message: `${label(from)} が ${owner} の集約の表（${table}）を読んでいる。集約をまたぐ読み取りは持ち主の集約の query.ts（read model）に置く` })
      }
    }
    return {
      Literal: (node) => typeof node.value === 'string' && checkSql(node, node.value),
      TemplateElement: (node) => checkSql(node, node.value.cooked ?? node.value.raw),
      Program(node) {
        if (from.kind === 'unplaced') context.report({ node, message: '置き場の決まっていないファイル。集約の中は domain・repository・query・usecase・routes、shared の中は domain・repository・usecase・http のどれかに置く' })
      },
      ImportDeclaration: (node) => check(node, node.source),
      ExportNamedDeclaration: (node) => check(node, node.source),
      ExportAllDeclaration: (node) => check(node, node.source),
      ImportExpression: (node) => check(node, node.source),
    }
  },
}

export default { meta: { name: 'layers' }, rules: { boundary } }
