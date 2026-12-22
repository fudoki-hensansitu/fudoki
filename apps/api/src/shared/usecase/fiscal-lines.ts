import { childIdsOf, idsOf, listParentIds, searchParentIds } from '../domain'
import type { Ctx } from '../repository/db'
import type { SearchQuery } from '../repository/search'
import { getDetail, getSubject, listDetails, listSubjects, searchLines, type LocatedRow, type Tree } from '../repository/tree'

type Page = { page_size: number; page_token?: string }

export function lineOps<S, D>(kind: 'expenditure' | 'revenue', tree: Tree, to: { subject(row: LocatedRow): S; detail(row: LocatedRow): D }) {
  const subject = `${kind}_subject` as const
  const detail = `${kind}_detail` as const
  const childId = (of: typeof subject | typeof detail, name: string | undefined, parent: readonly string[], field: string) => (name === undefined ? undefined : childIdsOf(of, name, parent, field)[2])
  return {
    async listSubjects(ctx: Ctx, { parent, level, parent_subject, page_size, page_token }: { parent: string; level?: string; parent_subject?: string } & Page) {
      const p = listParentIds(subject, false, parent)
      const r = await listSubjects(ctx, tree, p[0], p[1], { level, parent_subject_id: childId(subject, parent_subject, p, 'parent_subject') }, { page_size, page_token })
      return { subjects: r.rows.map(to.subject), next_page_token: r.next_page_token }
    },
    getSubject: async (ctx: Ctx, { name }: { name: string }) => to.subject(await getSubject(ctx, tree, idsOf(subject, name))),
    async listDetails(ctx: Ctx, input: { parent: string; subject?: string; breakdown?: string; depth?: number; parent_detail?: string } & Page) {
      const { breakdown, depth, page_size, page_token } = input
      const p = listParentIds(detail, false, input.parent)
      const subject_id = childId(subject, input.subject, p, 'subject')
      const parent_detail_id = childId(detail, input.parent_detail, p, 'parent_detail')
      const r = await listDetails(ctx, tree, p[0], p[1], { subject_id, breakdown, depth, parent_detail_id }, { page_size, page_token })
      return { details: r.rows.map(to.detail), next_page_token: r.next_page_token }
    },
    getDetail: async (ctx: Ctx, { name }: { name: string }) => to.detail(await getDetail(ctx, tree, idsOf(detail, name))),
    async searchSubjects(ctx: Ctx, input: SearchQuery & { parent: string }) {
      const r = await searchLines(ctx, tree, 'subjects', input, searchParentIds(kind, input.parent))
      return { subjects: r.rows.map(to.subject), next_page_token: r.next_page_token, origins: r.origins }
    },
    async searchDetails(ctx: Ctx, input: SearchQuery & { parent: string }) {
      const r = await searchLines(ctx, tree, 'details', input, searchParentIds(kind, input.parent))
      return { details: r.rows.map(to.detail), next_page_token: r.next_page_token, origins: r.origins }
    },
  }
}
