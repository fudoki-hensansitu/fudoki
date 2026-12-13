import { ProjectScreen, type ProjectProps } from '../../../../jurisdiction/project/page'

export default function Project(props: ProjectProps) {
  return <ProjectScreen key={props.town.code} {...props} />
}
