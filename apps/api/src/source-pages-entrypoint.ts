import { WorkerEntrypoint } from 'cloudflare:workers'
import type { Env } from './env'
import { readSourcePage, type SourcePageResult } from './source-pages'

export class SourcePages extends WorkerEntrypoint<Env> {
  async readPage(input: unknown): Promise<SourcePageResult> {
    return readSourcePage(this.env.DB, input)
  }
}
