import { assemblyRoutes } from './assembly/routes'
import { evaluationRoutes } from './evaluation/routes'
import { expenditureRoutes } from './expenditure/routes'
import { jurisdictionRoutes } from './jurisdiction/routes'
import { projectRoutes } from './project/routes'
import { revenueRoutes } from './revenue/routes'
import { routes } from './shared/http'

export const apiRoutes = routes().route('/', jurisdictionRoutes).route('/', assemblyRoutes).route('/', expenditureRoutes).route('/', evaluationRoutes).route('/', projectRoutes).route('/', revenueRoutes)

apiRoutes.openAPIRegistry.registerComponent('securitySchemes', 'bearer', { type: 'http', scheme: 'bearer', description: 'API key (sk_...) sent as Authorization: Bearer' })

export type AppType = typeof apiRoutes

export type { AssistantTool, AssistantToolResult, WebOpInput, WebOpName, WebOpOutput, WebResult, WebRpc } from './web-ops'
