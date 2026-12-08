import { toolText } from '../../tool-text'
import { View, type ViewResult } from '../../chat/views/schema'
import { logError } from '../log'

const text = (t: string) => [{ type: 'text' as const, text: t }]

export const viewError = (message: string): ViewResult => ({ content: text(message), isError: true })

export function viewResult(message: string, view: View): ViewResult {
  const r = View.safeParse(view)
  if (!r.success) {
    logError(r.error)
    return viewError('部品のデータを組めませんでした。表や文で答えてください')
  }
  return { content: text(message), view: r.data }
}

export const toModelOutput = ({ output }: { output: unknown }) => ({ type: 'text' as const, value: toolText(output) })

export const SHOWN = '利用者の画面に部品を描きました。部品に出ている数字を文で繰り返さず、問いへの答えと要点だけを短く書いてください。'
