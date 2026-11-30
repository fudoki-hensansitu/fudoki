// 事業の集約の表。事業（project）は年度をまたぐ根で、事業の年度（project_year）は当初予算・決算の内訳を指す外部キーだけを持つ。
// 名前・金額は歳出の集約の内訳から引くので、行を組む読み取りは read model（query.ts）に置く。ほかの集約はこの表を読まない。
export const PROJECT_TABLE = 'project'
export const PROJECT_YEAR_BASE = 'project_year'
