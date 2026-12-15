with single as (
    select sheet_id, any_value(project_id) as project_id
    from {{ ref('int_evaluation__sheet_projects') }}
    group by sheet_id
    having count(*) = 1
),
projects as (
    select s.jurisdiction_code, s.fiscal_year, g.project_id,
        sum(s.settled_yen) as sheets_yen, count(*) as sheets
    from single g
    join {{ ref('int_evaluation__sheets') }} s using (sheet_id)
    where s.settled_yen is not null
    group by s.jurisdiction_code, s.fiscal_year, g.project_id
),
rates as (
    select p.jurisdiction_code, p.fiscal_year, count(*) as comparable,
        count(*) filter (where abs(p.sheets_yen - y.settled_yen) <= 1000 * p.sheets) as matched
    from projects p
    join {{ ref('int_project__years') }} y on y.project_id = p.project_id and y.fiscal_year = p.fiscal_year
    where y.settled_yen is not null
    group by p.jurisdiction_code, p.fiscal_year
)
select r.jurisdiction_code, r.fiscal_year, r.comparable, r.matched, e.reason
from rates r
left join {{ ref('evaluation_settled_exception') }} e
    on e.jurisdiction_code = r.jurisdiction_code and e.fiscal_year = r.fiscal_year
where r.comparable >= 20
    and (r.matched < 0.7 * r.comparable) != (e.jurisdiction_code is not null)
    and {{ only_jurisdictions('r.jurisdiction_code') }}
