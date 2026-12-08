export type Household = {
  spouse: boolean
  dependents: number
  children: number
  over40: boolean
  bonusMonths: number
}

export const STANDARD: Household = { spouse: false, dependents: 0, children: 0, over40: false, bonusMonths: 0 }

export function employmentDeduction(salary: number) {
  if (salary <= 1_900_000) return Math.min(salary, 650_000)
  if (salary <= 3_600_000) return Math.floor(salary * 0.3) + 80_000
  if (salary <= 6_600_000) return Math.floor(salary * 0.2) + 440_000
  if (salary <= 8_500_000) return Math.floor(salary * 0.1) + 1_100_000
  return 1_950_000
}

const HEALTH = 0.0991 / 2
const CARE = 0.0159 / 2
const PENSION = 0.183 / 2
const EMPLOYMENT = 0.0055
const PENSION_CAP = 650_000
const PENSION_BONUS_CAP = 1_500_000
const HEALTH_CAP = 1_390_000
const HEALTH_BONUS_CAP = 5_730_000

export function socialInsurance(monthly: number, h: Household) {
  const health = HEALTH + (h.over40 ? CARE : 0)
  const bonus = monthly * h.bonusMonths
  const month = Math.min(monthly, HEALTH_CAP) * health + Math.min(monthly, PENSION_CAP) * PENSION + monthly * EMPLOYMENT
  const yearBonus = Math.min(bonus, HEALTH_BONUS_CAP) * health + Math.min(bonus, PENSION_BONUS_CAP) * PENSION + bonus * EMPLOYMENT
  return Math.round(month * 12 + yearBonus)
}

const BASIC = 430_000
const SPOUSE = 330_000
const DEPENDENT = 330_000
const GAP = 50_000

const FLAT_CITY = 3_000
const FLAT_PREF = 1_000

export type ResidentTax = {
  salary: number
  city: number
  pref: number
}

const DESIGNATED = new Set(['011002', '041009', '111007', '121002', '141003', '141305', '141500', '151009', '221007', '221309', '231002', '261009', '271004', '271403', '281000', '331007', '341002', '401005', '401307', '431001'])

export function residentTax(monthly: number, h: Household = STANDARD, code = ''): ResidentTax {
  const salary = Math.round(monthly * (12 + h.bonusMonths))
  const income = Math.max(0, salary - employmentDeduction(salary))
  const people = 1 + (h.spouse ? 1 : 0) + h.dependents + h.children
  const family = people > 1
  if (income <= 350_000 * people + 100_000 + (family ? 210_000 : 0)) return { salary, city: 0, pref: 0 }
  const flat = { city: FLAT_CITY, pref: FLAT_PREF }
  if (income <= 350_000 * people + 100_000 + (family ? 320_000 : 0)) return { salary, ...flat }
  const deductions = socialInsurance(monthly, h) + BASIC + (h.spouse ? SPOUSE : 0) + h.dependents * DEPENDENT
  const taxable = Math.floor(Math.max(0, income - deductions) / 1000) * 1000
  const gap = GAP * (1 + (h.spouse ? 1 : 0) + h.dependents)
  const adjust = taxable <= 2_000_000 ? Math.min(gap, taxable) * 0.05 : Math.max((gap - (taxable - 2_000_000)) * 0.05, 2_500)
  const cityRate = DESIGNATED.has(code) ? 0.08 : 0.06
  const part = (rate: number) => Math.max(0, Math.floor((taxable * rate - adjust * rate * 10) / 100) * 100)
  return { salary, city: part(cityRate) + flat.city, pref: part(0.1 - cityRate) + flat.pref }
}
