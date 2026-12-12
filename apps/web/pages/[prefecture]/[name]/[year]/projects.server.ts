import { defineHandler, defineHead } from 'void'
import { placeOf, projectsProps, yearHeadOf } from '../../_loader'
import type { ProjectsProps } from '../../../../jurisdiction/projects/page'

export const loader = defineHandler<ProjectsProps>((c) => projectsProps(c, placeOf(c)))
export const head = defineHead<ProjectsProps>((_c, props) => yearHeadOf(props, 'projects'))
