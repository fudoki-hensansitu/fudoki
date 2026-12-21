import { expenditureSetsuMaster } from '@fudoki/fiscal/setsu-master'

const LABEL_OF = new Map(expenditureSetsuMaster().map((s) => [s.expenditure_setsu_id, s.label] as const))

export function setsuLabelOf(setsuId: string): string | undefined {
  return LABEL_OF.get(setsuId)
}
