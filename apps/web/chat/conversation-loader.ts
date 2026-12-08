import type { Conversation as ConversationView } from './conversation'

let loaded: typeof ConversationView | undefined

export const loadConversation = () => import('./conversation').then((m) => (loaded = m.Conversation))

export const loadedConversation = () => loaded
