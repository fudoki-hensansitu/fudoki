export const parentOf = (name: string): string => name.slice(0, name.lastIndexOf('/', name.lastIndexOf('/') - 1))

export const idOf = (name: string): string => name.slice(name.lastIndexOf('/') + 1)

export const jurisdictionCodeOf = (name: string): string => name.split('/')[1]!
