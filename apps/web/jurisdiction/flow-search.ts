export interface Searchable<T> {
  id: string
  name: string
  group?: true
  subRows?: T[]
}

export function searchTree<T extends Searchable<T>>(rows: T[], term: string): { rows: T[]; open: Record<string, boolean> } {
  const word = term.toLowerCase()
  const open: Record<string, boolean> = {}
  const keep = (row: T): T[] => {
    const below = (row.subRows ?? []).flatMap(keep)
    if (below.length) open[row.id] = true
    if (!row.group && row.name.toLowerCase().includes(word)) return [row]
    return below.length ? [{ ...row, subRows: below }] : []
  }
  return { rows: rows.flatMap(keep), open }
}
