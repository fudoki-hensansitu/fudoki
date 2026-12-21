import { jurisdictionParent } from '../jurisdiction/repository'
import type { Ctx } from '../shared/repository/db'
import { listMeetingRows, listMemberRows, type MeetingFilter } from './repository'

async function underJurisdiction<T>(ctx: Ctx, code: string, page: Promise<T>): Promise<T> {
  const parent = jurisdictionParent(ctx, code)
  const [found, rows] = await Promise.all([parent.found.first(), page])
  if (!found) throw parent.notFound()
  return rows
}

export const listMeetings = (ctx: Ctx, f: MeetingFilter) => underJurisdiction(ctx, f.jurisdiction_code, listMeetingRows(ctx, f))

export const listMembers = (ctx: Ctx, code: string, pageSize: number, pageToken?: string) => underJurisdiction(ctx, code, listMemberRows(ctx, code, pageSize, pageToken))
