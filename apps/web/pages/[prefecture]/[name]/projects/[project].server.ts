import { defineHandler, defineHead } from 'void'
import { projectFallbackHead, projectHead } from '../../../../jurisdiction/html'
import type { ProjectProps } from '../../../../jurisdiction/project/page'
import { projectProps } from '../../_project'

export const loader = defineHandler<ProjectProps>((c) => projectProps(c, `/${c.req.param('prefecture') ?? ''}/${c.req.param('name') ?? ''}`, c.req.param('project') ?? ''))
export const head = defineHead<ProjectProps>((_c, p) => (p.project ? projectHead(p.town, p.project) : projectFallbackHead(p.town, p.id)))
