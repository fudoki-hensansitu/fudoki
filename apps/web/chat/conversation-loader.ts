// 会話の本体（AI SDK など）は重いので lazy に読む。入口で送ったときに読み始め、読み終えていれば移った先の会話の画面は待たずに描く。
// 待つ間の「会話を開いています…」を挟まずに描けるので、入口から会話の画面への移り（view transition）が途切れずにつながる
import type { Conversation as ConversationView } from './conversation'

let loaded: typeof ConversationView | undefined

export const loadConversation = () => import('./conversation').then((m) => (loaded = m.Conversation))

/** 読み終えていればその部品。まだなら undefined（呼ぶ側は lazy で待つ） */
export const loadedConversation = () => loaded
