import { defineHandler, defineHead } from 'void'
import { placeOf, projectsProps, toLatest, yearHeadOf } from '../../_loader'
import type { ProjectsProps } from '../../../../jurisdiction/projects/page'

export const loader = defineHandler<ProjectsProps>((c) => {
  const place = placeOf(c)
  return place.year === undefined ? toLatest(c, place.path, 'projects') : projectsProps(c, place)
})
export const head = defineHead<ProjectsProps>((_c, props) => yearHeadOf(props, 'projects'))
