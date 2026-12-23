import { beforeEach, describe, expect, test } from 'bun:test'
import type { Db } from './db'
import { forgetServing, unavailableReason } from './serving'

type Answer = () => Promise<{ value: string } | null>
let answer: Answer
let reads: number
const db = { prepare: () => ({ first: () => (reads++, answer()) }) } as unknown as Db
const says = (value: string): Answer => async () => ({ value })
const fails: Answer = () => Promise.reject(new Error('D1 DB is overloaded'))
const hangs: Answer = () => new Promise(() => {})
const at = (seconds: number) => unavailableReason(db, seconds * 1000, { known: 5, unknown: 5 })

const STOPPED = '提供を停止しています'
const BUSY = expect.stringContaining('一時的に')

beforeEach(() => {
  forgetServing()
  reads = 0
})

describe('kill switch の値', () => {
  test('提供中と読めたら1分は読み直さず、1分で止めたことに気づく', async () => {
    answer = says('on')
    expect(await at(0)).toBeUndefined()
    answer = says('off')
    expect(await at(59)).toBeUndefined()
    expect(reads).toBe(1)
    expect(await at(60)).toBe(STOPPED)
    expect(await at(61)).toBe(STOPPED)
    answer = says('on')
    expect(await at(62)).toBeUndefined()
  })

  test('読めない・返ってこないときは、5分以内に提供中と読めていれば続ける', async () => {
    for (const broken of [fails, hangs]) {
      forgetServing()
      answer = says('on')
      expect(await at(0)).toBeUndefined()
      answer = broken
      expect(await at(120)).toBeUndefined()
      expect(await at(299)).toBeUndefined()
      expect(await at(300)).toEqual(BUSY)
    }
  })

  test('一度も読めていない・行が無い・止めた後に読めないときは出さない', async () => {
    for (const broken of [fails, hangs]) {
      answer = broken
      expect(await at(0)).toEqual(BUSY)
    }
    answer = async () => null
    expect(await at(1)).toBe(STOPPED)
    answer = says('off')
    expect(await at(2)).toBe(STOPPED)
    answer = fails
    expect(await at(3)).toEqual(BUSY)
  })

  test('読みが重なっても、提供中と読めたことを覚える', async () => {
    const releases: ((row: { value: string }) => void)[] = []
    answer = () => new Promise((resolve) => releases.push(resolve))
    const first = at(0)
    const second = at(1)
    releases[0]!({ value: 'on' })
    expect(await first).toBeUndefined()
    expect(await at(2)).toBeUndefined()
    expect(reads).toBe(2)
    releases[1]!({ value: 'on' })
    expect(await second).toBeUndefined()
  })

  test('止めたと読めた後に、前から待っていた読みが提供中を返しても、覚えない', async () => {
    let release = (_: { value: string }) => {}
    answer = says('on')
    await at(0)
    answer = () => new Promise((resolve) => (release = resolve))
    expect(await at(60)).toBeUndefined()
    answer = says('off')
    expect(await at(61)).toBe(STOPPED)
    release({ value: 'on' })
    await Bun.sleep(1)
    expect(await at(62)).toBe(STOPPED)
  })
  test('再開後に提供中と読めたら、前から待っていた読みが止めたと返しても、忘れない', async () => {
    let release = (_: { value: string }) => {}
    answer = () => new Promise((resolve) => (release = resolve))
    const old = at(0)
    answer = says('on')
    expect(await at(1)).toBeUndefined()
    release({ value: 'off' })
    expect(await old).toBe(STOPPED)
    answer = fails
    expect(await at(120)).toBeUndefined()
  })
})
