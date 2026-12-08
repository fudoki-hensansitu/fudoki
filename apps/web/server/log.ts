const MAX_MESSAGE = 200

const field = (e: unknown, key: string): unknown => (e && typeof e === 'object' ? (e as Record<string, unknown>)[key] : undefined)
const nameOf = (e: unknown) => {
  const name = field(e, 'name')
  return typeof name === 'string' ? name : e === undefined || e === null ? undefined : typeof e
}

export function safeError(e: unknown) {
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : undefined
  const statusCode = field(e, 'statusCode')
  const lastError = nameOf(field(e, 'lastError'))
  const cause = nameOf(field(e, 'cause'))
  return {
    name: nameOf(e) ?? 'unknown',
    ...(message ? { message: message.length > MAX_MESSAGE ? `${message.slice(0, MAX_MESSAGE)}…` : message } : {}),
    ...(typeof statusCode === 'number' ? { statusCode } : {}),
    ...(lastError ? { lastError } : {}),
    ...(cause ? { cause } : {}),
  }
}

export function logError(e: unknown) {
  console.error(safeError(e))
}

export interface StepLogInput {
  stepNumber: number
  finishReason: string
  usage: { inputTokens?: number; outputTokens?: number; inputTokenDetails?: { cacheReadTokens?: number }; outputTokenDetails?: { reasoningTokens?: number } }
  toolCalls: { toolCallId: string; toolName: string }[]
  performance: { stepTimeMs: number; responseTimeMs: number; timeToFirstOutputMs?: number; toolExecutionMs: Readonly<Record<string, number>> }
}

export function stepLog(s: StepLogInput) {
  const tools: Record<string, number> = {}
  for (const call of s.toolCalls) tools[call.toolName] = (tools[call.toolName] ?? 0) + Math.round(s.performance.toolExecutionMs[call.toolCallId] ?? 0)
  return {
    event: 'chat.step',
    step: s.stepNumber,
    finish: s.finishReason,
    inputTokens: s.usage.inputTokens ?? 0,
    cachedTokens: s.usage.inputTokenDetails?.cacheReadTokens ?? 0,
    outputTokens: s.usage.outputTokens ?? 0,
    reasoningTokens: s.usage.outputTokenDetails?.reasoningTokens ?? 0,
    stepMs: Math.round(s.performance.stepTimeMs),
    modelMs: Math.round(s.performance.responseTimeMs),
    firstMs: s.performance.timeToFirstOutputMs === undefined ? null : Math.round(s.performance.timeToFirstOutputMs),
    toolMs: tools,
  }
}

export function logTiming(e: { connectMs: number; totalMs: number; steps: number; error: string }) {
  console.log({ event: 'chat.done', ...e })
}

export function logStep(s: StepLogInput) {
  console.log(stepLog(s))
}
