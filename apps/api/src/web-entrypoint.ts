import { WorkerEntrypoint } from 'cloudflare:workers'
import type { Env } from './env'
import { assistantTools, callWebOp, type AssistantTool, type WebResult } from './web-ops'

export class Web extends WorkerEntrypoint<Env> {
  async call(name: string, input: unknown): Promise<WebResult<unknown>> {
    return callWebOp(this.env, name, input)
  }

  async tools(): Promise<AssistantTool[]> {
    return assistantTools()
  }
}
