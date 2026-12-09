import { z } from 'zod'
import type { LocalFinance } from '../../jurisdiction/types'

const node = z.object({
  id: z.string(),
  label: z.string(),
  yen: z.number(),
  tone: z.enum(['in', 'out', 'rest']),
  base: z.number().optional(),
})
const per = z.object({ label: z.string(), yen: z.number() }).nullable()

const documentKind = z.enum(['initial', 'settlement'])

const moneyFlow = z.object({
  kind: z.literal('money_flow'),
  v: z.literal(1),
  data: z.object({
    name: z.string(),
    year: z.number(),
    document_kind: documentKind,
    flow: z.object({
      words: z.tuple([z.string(), z.string()]),
      revenue: z.number(),
      expenditure: z.number(),
      incoming: z.array(node),
      outgoing: z.array(node),
      perIn: per,
      perOut: per,
    }),
    path: z.string().nullable(),
  }),
})

const isFinanceRow = (v: unknown) =>
  typeof v === 'object' && v !== null && typeof (v as { year?: unknown }).year === 'number' && Object.values(v).every((x) => x === null || typeof x === 'number')

export const FINANCE_SECTIONS = ['debt', 'free'] as const
const isFinanceSection = (s: string): s is (typeof FINANCE_SECTIONS)[number] => (FINANCE_SECTIONS as readonly string[]).includes(s)

const localFinance = z.object({
  kind: z.literal('local_finance'),
  v: z.literal(1),
  data: z.object({
    name: z.string(),
    finance: z.array(z.custom<LocalFinance>((v) => isFinanceRow(v))).min(1),
    population: z.object({ people: z.number(), asOf: z.string() }).nullable(),
    prefecture: z.boolean(),
    sections: z.array(z.enum([...FINANCE_SECTIONS, 'indicators'])).transform((s) => s.filter(isFinanceSection)).pipe(z.array(z.enum(FINANCE_SECTIONS)).min(1)),
    path: z.string(),
  }),
})

const tableRow = z.object({
  name: z.string(),
  level: z.string().nullable(),
  under: z.string().nullable(),
  department: z.string().nullable(),
  yen: z.number().nullable(),
  url: z.string().nullable(),
  where: z.string().nullable(),
})

const expenditureTable = z.object({
  kind: z.literal('expenditure_table'),
  v: z.literal(1),
  data: z.object({
    table: z.enum(['subjects', 'details']),
    title: z.string(),
    amountLabel: z.string(),
    groups: z.array(z.object({ heading: z.string().nullable(), rows: z.array(tableRow) })),
    hasMore: z.boolean(),
    path: z.string().nullable(),
  }),
})

export const View = z.discriminatedUnion('kind', [moneyFlow, localFinance, expenditureTable])
export type View = z.infer<typeof View>
export type ViewKind = View['kind']
export type ViewData<K extends ViewKind> = Extract<View, { kind: K }>['data']

export type ViewResult = { content: { type: 'text'; text: string }[]; view: View } | { content: { type: 'text'; text: string }[]; isError: true }

export function readView(output: unknown): View | undefined {
  const view = (output as { view?: unknown } | undefined)?.view
  if (view === undefined) return undefined
  const r = View.safeParse(view)
  return r.success ? r.data : undefined
}
