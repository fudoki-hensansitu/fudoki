import { assemblyTools } from './assembly/usecase'
import { evaluationTools } from './evaluation/usecase'
import { expenditureTools } from './expenditure/usecase'
import { jurisdictionTools } from './jurisdiction/usecase'
import { projectTools } from './project/usecase'
import { revenueTools } from './revenue/usecase'
import type { Tool } from './shared/usecase'

export const tools: Tool[] = [
  jurisdictionTools.list,
  jurisdictionTools.get,
  assemblyTools.listMeetings,
  assemblyTools.getMeeting,
  assemblyTools.listMembers,
  expenditureTools.list,
  expenditureTools.searchSubjects,
  expenditureTools.searchDetails,
  expenditureTools.getLine,
  revenueTools.list,
  revenueTools.searchSubjects,
  revenueTools.searchDetails,
  revenueTools.getLine,
  evaluationTools.list,
  evaluationTools.get,
  evaluationTools.getSheet,
  evaluationTools.searchSheets,
  evaluationTools.countSheets,
  projectTools.get,
  projectTools.search,
]
