import { assemblyTools } from './assembly/usecase'
import { evaluationTools } from './evaluation/usecase'
import { expenditureTools } from './expenditure/usecase'
import { jurisdictionTools } from './jurisdiction/usecase'
import { projectTools } from './project/usecase'
import { revenueTools } from './revenue/usecase'
import type { Tool } from './shared/usecase'

export const TOOLS = {
  list_jurisdictions: jurisdictionTools.list,
  get_jurisdiction: jurisdictionTools.get,
  list_expenditures: expenditureTools.list,
  get_expenditure: expenditureTools.get,
  list_expenditure_subjects: expenditureTools.listSubjects,
  get_expenditure_subject: expenditureTools.getSubject,
  list_expenditure_details: expenditureTools.listDetails,
  get_expenditure_detail: expenditureTools.getDetail,
  search_expenditure_subjects: expenditureTools.searchSubjects,
  search_expenditure_details: expenditureTools.searchDetails,
  list_revenues: revenueTools.list,
  get_revenue: revenueTools.get,
  list_revenue_subjects: revenueTools.listSubjects,
  get_revenue_subject: revenueTools.getSubject,
  list_revenue_details: revenueTools.listDetails,
  get_revenue_detail: revenueTools.getDetail,
  search_revenue_subjects: revenueTools.searchSubjects,
  search_revenue_details: revenueTools.searchDetails,
  list_evaluations: evaluationTools.list,
  get_evaluation: evaluationTools.get,
  list_evaluation_sheets: evaluationTools.listSheets,
  get_evaluation_sheet: evaluationTools.getSheet,
  get_evaluation_sheet_text: evaluationTools.getSheetText,
  search_evaluation_sheets: evaluationTools.searchSheets,
  count_evaluation_sheets: evaluationTools.countSheets,
  list_projects: projectTools.list,
  get_project: projectTools.get,
  list_project_years: projectTools.listYears,
  search_project_years: projectTools.search,
  list_assembly_meetings: assemblyTools.listMeetings,
  get_assembly_meeting: assemblyTools.getMeeting,
  list_assembly_speeches: assemblyTools.listSpeeches,
  list_assembly_members: assemblyTools.listMembers,
  get_assembly_member: assemblyTools.getMember,
}

export const tools: Tool[] = Object.values(TOOLS)
