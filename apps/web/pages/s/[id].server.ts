import { defineHandler, defineHead } from 'void'
import { SESSION_HEAD, sessionProps, type SessionProps } from './_session'

export const loader = defineHandler<SessionProps>((c) => sessionProps(c, c.req.param('id') ?? ''))
export const head = defineHead<SessionProps>(() => SESSION_HEAD)
