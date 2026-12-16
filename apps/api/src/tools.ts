import { assemblyTools } from './assembly/usecase'
import { evaluationTools } from './evaluation/usecase'
import { expenditureTools } from './expenditure/usecase'
import { jurisdictionTools } from './jurisdiction/usecase'
import { projectTools } from './project/usecase'
import { revenueTools } from './revenue/usecase'
import type { Tool } from './shared/usecase'

export const tools: Tool[] = [
  ...Object.values(jurisdictionTools),
  ...Object.values(expenditureTools),
  ...Object.values(revenueTools),
  ...Object.values(evaluationTools),
  ...Object.values(projectTools),
  ...Object.values(assemblyTools),
]
