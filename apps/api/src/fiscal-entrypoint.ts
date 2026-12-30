import { WorkerEntrypoint } from 'cloudflare:workers'
import type { Env } from './env'
import { assistantTools, callFiscalOp, type AssistantTool, type FiscalResult } from './fiscal-ops'

export class Fiscal extends WorkerEntrypoint<Env> {
  async call(name: string, input: unknown): Promise<FiscalResult<unknown>> {
    return callFiscalOp(this.env, name, input)
  }

  async tools(): Promise<AssistantTool[]> {
    return assistantTools()
  }
}

export class Web extends Fiscal {}
