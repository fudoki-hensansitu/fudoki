import { WorkerEntrypoint } from 'cloudflare:workers'
import type { Env } from './env'
import { assistantTools, callAssistantTool, callWebOp, type AssistantTool, type AssistantToolResult, type WebResult } from './web-ops'

export class Web extends WorkerEntrypoint<Env> {
  async call(name: string, input: unknown): Promise<WebResult<unknown>> {
    return callWebOp(this.env, name, input)
  }

  async tools(): Promise<AssistantTool[]> {
    return assistantTools()
  }

  async runTool(name: string, input: unknown): Promise<WebResult<AssistantToolResult>> {
    return callAssistantTool(this.env, name, input)
  }
}
