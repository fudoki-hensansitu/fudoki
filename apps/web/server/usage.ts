import type { AnalyticsDataset } from './env'
import { logError } from './log'

export interface Usage {
  kind: 'chat'
  model: string
  inputTokens: number
  outputTokens: number
  tools: Record<string, number>
  steps: number
  durationMs: number
  error: '' | 'model' | 'api' | 'aborted' | 'invalid'
}

export function writeUsage(dataset: AnalyticsDataset | undefined, u: Usage) {
  if (!dataset) return
  const names = Object.keys(u.tools).sort()
  const calls = names.reduce((n, k) => n + u.tools[k]!, 0)
  try {
    dataset.writeDataPoint({
      indexes: [u.model || u.kind],
      blobs: [u.kind, u.model, names.map((k) => `${k}:${u.tools[k]}`).join(','), u.error],
      doubles: [u.inputTokens, u.outputTokens, calls, u.steps, u.durationMs, u.error ? 1 : 0],
    })
  } catch (e) {
    logError(e)
  }
}
