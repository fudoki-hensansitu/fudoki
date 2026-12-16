import { z } from 'zod'
import { nextPageToken, type Ctx, type Tool } from '../shared/usecase'
import { searchSheets } from './query'
import { EvaluationOriginRow, SheetRow } from './repository'
import { SheetSearchInput, evaluationTools } from './usecase'

export const LegacySheetSearchOutput = z.strictObject({ sheets: z.array(SheetRow), next_page_token: nextPageToken, origins: z.array(EvaluationOriginRow) })

export const evaluationWebOps = {
  searchSheets: {
    ...evaluationTools.searchSheets,
    output: LegacySheetSearchOutput,
    run: (ctx: Ctx, input: z.output<typeof SheetSearchInput>) => searchSheets(ctx, input),
  },
} satisfies Record<string, Tool>
