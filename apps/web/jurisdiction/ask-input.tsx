// 自治体の頁の入口の聞く欄（試作）。打った文の中の分野・財政の語を、変換を確定して手が止まったところでチップに変え、
// 送る前に入力欄の下へその語の下見（分野の金額と主な事業・借金と貯金）を出す。送るとチップは語のまま文に戻して AI に渡す
import * as React from 'react'
import { ArrowRightIcon, XIcon } from '@phosphor-icons/react'
import {
  createTokenInputController,
  TokenInput,
  TokenInputEditor,
  TokenInputToken,
  TokenInputTokenRemove,
  type Token,
  type TokenInputValue,
  type TokenInputValueChangeDetails,
} from '@ui-sdk/react/token-input'
import { Spinner } from '@/components/ui/spinner'
import { titleVariants } from '@/components/ui/title'
import { Link } from '../nav/link'
import { Amt } from './app/amount'
import { listPage, type ListQuery, type ProjRow } from './app/api'
import type { Field } from './app/data'
import { reiwa, type LocalFinance } from './types'
import { MAX_TEXT } from '../chat/composer'
import { cn } from '@/lib/utils'
import { COFOG_WORDS } from '@fudoki/fiscal/cofog-words'
import { frameOf } from './domains'

type Metric = 'debt' | 'savings'
type Term = { word: string; type: 'field' | 'metric'; value: string }

const METRIC_WORDS: [word: string, metric: Metric][] = [
  ['借金', 'debt'],
  ['地方債', 'debt'],
  ['貯金', 'savings'],
  ['基金', 'savings'],
  ['積立金', 'savings'],
]

// 分野の名前（「福祉・子育て」とその前後）と、住民の言い方を COFOG に引く語表（保育園→10.4 なら福祉・子育て）から語を集める。
// 自治体にその分野の支出が無い語はチップにしない
function buildTerms(fields: Field[], hasFinance: boolean): Term[] {
  const shown = new Set(fields.map((f) => f.id))
  const terms = new Map<string, Term>()
  const add = (word: string, field: string) => {
    if (word.length >= 2 && shown.has(field) && !terms.has(word)) terms.set(word, { word, type: 'field', value: field })
  }
  for (const f of fields) if (f.id !== 'other' && f.id !== 'boei') for (const w of [f.name, ...f.name.split('・')]) add(w, f.id)
  for (const [word, code] of COFOG_WORDS) {
    const field = frameOf(code)?.id
    if (field) add(word, field)
  }
  if (hasFinance) for (const [w, m] of METRIC_WORDS) terms.set(w, { word: w, type: 'metric', value: m })
  return [...terms.values()]
}

type Hit = { start: number; end: number; term: Term; label: string }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// 日本語は語の区切りが無いので、長い語を先に試して「保育園」を「保育」より優先する
function matcher(terms: Term[]) {
  if (terms.length === 0) return () => []
  const pattern = new RegExp([...terms].sort((a, b) => b.word.length - a.word.length).map((t) => escape(t.word)).join('|'), 'g')
  const byWord = new Map(terms.map((t) => [t.word, t]))
  return (value: TokenInputValue, skip: Set<string>): Hit[] => {
    const hits: Hit[] = []
    let offset = 0
    for (const s of value) {
      if (typeof s !== 'string') {
        offset += 1
        continue
      }
      for (const m of s.matchAll(pattern)) {
        if (skip.has(m[0])) continue
        hits.push({ start: offset + m.index, end: offset + m.index + m[0].length, term: byWord.get(m[0])!, label: m[0] })
      }
      offset += s.length
    }
    return hits
  }
}

const lengthOf = (value: TokenInputValue) => value.reduce((n, s) => n + (typeof s === 'string' ? s.length : 1), 0)
const toQuestion = (value: TokenInputValue) => value.map((s) => (typeof s === 'string' ? s : s.label)).join('').trim()
const tokenOf = (h: Hit): Token => ({ type: h.term.type, value: h.term.value, label: h.label })

function withTokens(value: TokenInputValue, hits: Hit[]): TokenInputValue {
  const out: TokenInputValue = []
  let offset = 0
  for (const s of value) {
    if (typeof s !== 'string') {
      out.push(s)
      offset += 1
      continue
    }
    let at = 0
    for (const h of hits.filter((x) => x.start >= offset && x.end <= offset + s.length)) {
      out.push(s.slice(at, h.start - offset), tokenOf(h))
      at = h.end - offset
    }
    out.push(s.slice(at))
    offset += s.length
  }
  return out.filter((s) => s !== '')
}

const IDLE_MS = 400

export function AskInput({
  fields,
  total,
  amountLabel,
  finance,
  fieldQuery,
  fieldHref,
  financeHref,
  onSubmit,
  pending = false,
  placeholder,
  onFocus,
  onPreview,
}: {
  fields: Field[]
  total: number
  amountLabel: string
  finance: LocalFinance[]
  fieldQuery: (field: string) => ListQuery
  fieldHref: (field: string) => string
  financeHref: string
  onSubmit: (text: string) => void | boolean | Promise<void | boolean>
  pending?: boolean
  placeholder: string
  onFocus?: () => void
  /** 下見を出しているか（出している間は頁が例の問いを隠す） */
  onPreview?: (showing: boolean) => void
}) {
  const [prompt] = React.useState(createTokenInputController)
  // 指で触る端末では Enter を改行にし、送るボタンで送る（Composer と同じ）
  const [touch, setTouch] = React.useState(false)
  React.useEffect(() => setTouch(matchMedia('(pointer: coarse)').matches), [])
  const [value, setValue] = React.useState<TokenInputValue>([])
  // ui-sdk は変換中の文字を値に入れないので、空欄の印（data-empty）が残って placeholder の後ろに打った文字が並ぶ。変換中は placeholder を消す。
  // placeholder は文字の流れの外（absolute）に置く。流れの中だと、全部消したときにカーソルが placeholder の後ろに回って改行されて見える
  const [composing, setComposing] = React.useState(false)
  const terms = React.useMemo(() => buildTerms(fields, finance.length > 0), [fields, finance.length])
  const scan = React.useMemo(() => matcher(terms), [terms])
  // 元に戻すでチップを文字に戻した語は、また手が止まってもチップにしない
  const dismissed = React.useRef(new Set<string>())
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)

  const convert = () => {
    const editor = prompt.editor
    const selection = editor.selection()
    if (editor.composing() || !selection || selection.start !== selection.end) return
    const current = prompt.getValue()
    const length = lengthOf(current)
    // 文の途中を直している間は変えない。ui-sdk の insert・replace は語の後ろに空白を足し、setValue はカーソルを末尾へ送るため。
    // 途中の語も、次に末尾で打って手が止まったときに変わる
    if (selection.start !== length) return
    // 末尾の語はまだ打っている途中かもしれない（「保育」の後に「園」が来る）ので、後ろに1字来てから変える。
    // 値が語（チップ）で終わると、ui-sdk は次の変換の文字をチップの前に入れてしまうこともある
    const hits = scan(current, dismissed.current).filter((h) => h.end < length)
    if (hits.length === 0) return
    prompt.setValue(withTokens(current, hits), { reason: 'imperative' })
    prompt.focus({ at: 'end' })
  }

  const onChange = (next: TokenInputValue, details: TokenInputValueChangeDetails) => {
    setValue(next)
    if (details.reason === 'undo') for (const t of details.removed) dismissed.current.add(t.label)
    clearTimeout(timer.current)
    if (details.reason === 'input-change' || details.reason === 'paste') timer.current = setTimeout(convert, IDLE_MS)
  }
  React.useEffect(() => () => clearTimeout(timer.current), [])

  const question = toQuestion(value)
  const over = question.length > MAX_TEXT
  const canSend = !pending && !over && question.length > 0
  const submit = () => {
    if (!canSend) return
    const sent = value
    clearTimeout(timer.current)
    prompt.clear()
    dismissed.current.clear()
    void Promise.resolve()
      .then(() => onSubmit(question))
      .then(
        (ok) => ok === false && prompt.getValue().length === 0 && prompt.setValue(sent),
        () => prompt.getValue().length === 0 && prompt.setValue(sent),
      )
  }

  const chips = uniqueTokens(value)
  const showing = chips.length > 0
  React.useEffect(() => onPreview?.(showing), [showing, onPreview])

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-14 items-end rounded-[28px] border bg-background shadow-[var(--shadow-pill)] focus-within:border-ring sm:min-h-18 sm:rounded-[36px] dark:bg-card">
        <TokenInput
          controller={prompt}
          onValueChange={onChange}
          submitShortcut={touch ? 'mod+enter' : 'enter'}
          copy="label"
          onSubmit={submit}
          disabled={pending}
          getTokenDescription={(t) => (t.type === 'field' ? '分野。Backspace で外せます' : '財政の指標。Backspace で外せます')}
          renderToken={(t) => (
            <TokenInputToken className="mx-1 inline-flex items-center gap-1 rounded-full bg-accent px-2 align-baseline text-accent-foreground data-selected:bg-primary data-selected:text-primary-foreground">
              {t.label}
              <TokenInputTokenRemove className="grid size-4 cursor-pointer place-items-center text-muted-foreground">
                <XIcon className="size-3" aria-hidden="true" />
              </TokenInputTokenRemove>
            </TokenInputToken>
          )}
        >
          <TokenInputEditor
            aria-label="風土記の AI への質問"
            placeholder={placeholder}
            onFocus={onFocus}
            onCompositionStart={() => {
              // 変換の途中で値を書き換えると変換が切れるので、待っている変換をやめる。変換を確定すると input-change でまた待つ
              clearTimeout(timer.current)
              setComposing(true)
            }}
            onCompositionEnd={() => setComposing(false)}
            className={cn(
              // oxlint-disable-next-line design/text-size -- Composer と同じく、PC で大きく打てる入力欄は見出しではないので段の外の 20px を許す
              'relative max-h-48 min-w-0 flex-1 overflow-y-auto py-4 pl-5 text-base leading-7 outline-none before:pointer-events-none before:absolute before:inset-x-0 before:top-4 before:truncate before:pl-5 before:text-muted-foreground sm:py-6 sm:pl-7 sm:text-xl sm:leading-8 sm:before:top-6 sm:before:pl-7',
              !composing && 'data-empty:before:content-[attr(aria-placeholder)]',
            )}
          />
        </TokenInput>
        <button
          type="button"
          onClick={submit}
          disabled={!canSend}
          aria-label="送る"
          className="m-2 grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground disabled:bg-muted disabled:text-muted-foreground sm:m-3 sm:size-13 [&_svg]:size-5 sm:[&_svg]:size-6"
        >
          {pending ? <Spinner /> : <ArrowRightIcon />}
        </button>
      </div>
      {over ? <p className="text-sm text-destructive tabular-nums">{`${question.length} / ${MAX_TEXT}字まで送れます`}</p> : null}
      {chips.length > 0 ? (
        <ul aria-label="打った語の下見" aria-live="polite" className="grid gap-3 sm:grid-cols-2">
          {chips.map((t) => {
            const field = t.type === 'field' ? fields.find((f) => f.id === t.value) : undefined
            if (t.type === 'field' && !field) return null
            return (
              <li key={`${t.type}:${t.value}`} className="animate-in fade-in slide-in-from-top-1 duration-300 motion-reduce:animate-none">
                {field ? (
                  <FieldPreview field={field} total={total} label={amountLabel} query={fieldQuery(t.value)} href={fieldHref(t.value)} />
                ) : (
                  <MetricPreview metric={t.value as Metric} finance={finance} href={financeHref} />
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}

function uniqueTokens(value: TokenInputValue): Token[] {
  const seen = new Map<string, Token>()
  for (const s of value) if (typeof s !== 'string' && !seen.has(`${s.type}:${s.value}`)) seen.set(`${s.type}:${s.value}`, s)
  return [...seen.values()].slice(-4)
}

const cardClass = 'flex h-full flex-col gap-2 rounded-[var(--radius-card)] border bg-background p-4 text-left'

function useTopProjects(q: ListQuery) {
  const key = JSON.stringify(q)
  const [rows, setRows] = React.useState<{ key: string; rows: ProjRow[] | null }>()
  React.useEffect(() => {
    let live = true
    listPage(q).then(
      (x) => live && setRows({ key, rows: x.rows.slice(0, 3) }),
      () => live && setRows({ key, rows: null }),
    )
    return () => {
      live = false
    }
  }, [key])
  return rows?.key === key ? rows.rows : undefined
}

function FieldPreview({ field, total, label, query, href }: { field: Field; total: number; label: string; query: ListQuery; href: string }) {
  const rows = useTopProjects(query)
  const share = total > 0 ? Math.round((field.yen / total) * 1000) / 10 : null
  return (
    <div className={cardClass}>
      <p className="text-sm text-muted-foreground">{`${field.name}・${label}`}</p>
      <p className="flex items-baseline gap-2">
        <Amt yen={field.yen} className={cn(titleVariants({ size: 'h3' }), 'text-primary')} />
        {share != null ? <span className="text-sm text-muted-foreground">{`一般会計の${share}%`}</span> : null}
      </p>
      {rows === undefined ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          {['w-4/5', 'w-3/5', 'w-2/3'].map((w) => <div key={w} className={cn('h-4 animate-pulse rounded bg-muted', w)} />)}
        </div>
      ) : rows && rows.length > 0 ? (
        <ol className="flex flex-col gap-1 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex justify-between gap-3">
              <span className="truncate">{r.name}</span>
              <Amt yen={r.yen} className="text-muted-foreground" plainUnit />
            </li>
          ))}
        </ol>
      ) : null}
      <Link href={href} className="mt-auto self-start text-sm text-primary underline-offset-4 hover:underline">事業を見る</Link>
    </div>
  )
}

function MetricPreview({ metric, finance, href }: { metric: Metric; finance: LocalFinance[]; href: string }) {
  const latest = finance.at(-1)
  if (!latest) return null
  const debt = metric === 'debt'
  return (
    <div className={cardClass}>
      <p className="text-sm text-muted-foreground">{`${debt ? 'まちの借金（地方債の残り）' : 'まちの貯金（積立金の残り）'}・${reiwa(latest.year)}決算`}</p>
      <Amt yen={debt ? latest.localBondBalance : latest.fundBalance} className={cn(titleVariants({ size: 'h3' }), 'text-primary')} />
      <p className="text-sm text-muted-foreground">
        {debt ? '貯金は ' : '借金は '}
        <Amt yen={debt ? latest.fundBalance : latest.localBondBalance} plainUnit />
      </p>
      <Link href={href} className="mt-auto self-start text-sm text-primary underline-offset-4 hover:underline">財政の指標を見る</Link>
    </div>
  )
}
