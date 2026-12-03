// 公開の MCP の tool の一覧。公開の /mcp（app.ts）と、web のアシスタントの tool（web-ops.ts の assistantTools）が同じ並び・説明・schema を使う
import { assemblyTools } from './assembly/usecase'
import { evaluationTools } from './evaluation/usecase'
import { expenditureTools } from './expenditure/usecase'
import { jurisdictionTools } from './jurisdiction/usecase'
import { projectTools } from './project/usecase'
import { revenueTools } from './revenue/usecase'
import type { Tool } from './shared/usecase'
import { topicTools } from './topic/usecase'

/** MCP の tool。並びは tools/list の順 */
export const tools: Tool[] = [
  jurisdictionTools.list,
  expenditureTools.list,
  expenditureTools.searchSubjects,
  expenditureTools.searchDetails,
  expenditureTools.getLine,
  revenueTools.get,
  revenueTools.searchSubjects,
  revenueTools.searchDetails,
  revenueTools.getLine,
  evaluationTools.list,
  evaluationTools.get,
  evaluationTools.getSheet,
  evaluationTools.searchSheets,
  projectTools.get,
  projectTools.search,
  topicTools.list,
  topicTools.get,
  topicTools.trend,
  assemblyTools.listMeetings,
  assemblyTools.getMeeting,
  assemblyTools.listMembers,
]
