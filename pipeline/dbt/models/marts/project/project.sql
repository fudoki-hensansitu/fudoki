with years as (
    select * from {{ ref('int_project__years') }}
),
coverage as (
    select distinct jurisdiction_code, account_name, fiscal_year from {{ ref('int_project__lines') }}
),
bounds as (
    select jurisdiction_code, account_name, max(fiscal_year) as last_covered
    from coverage group by all
),
latest as (
    select * from years qualify row_number() over (partition by project_id order by fiscal_year desc) = 1
),
spans as (
    select project_id, min(fiscal_year) as first_year, max(fiscal_year) as last_year from years group by project_id
),
parents as (
    select l.project_id, any_value(py.project_id) as parent_project_id
    from latest l
    join {{ ref('int_project__lines') }} line on line.detail_id = coalesce(l.initial_expenditure_detail_id, l.settlement_expenditure_detail_id)
    join (
        select project_id, initial_expenditure_detail_id as detail_id from years where initial_expenditure_detail_id is not null
        union all
        select project_id, settlement_expenditure_detail_id from years where settlement_expenditure_detail_id is not null
    ) py on py.detail_id = line.parent_detail_id
    group by l.project_id
)
select l.project_id, l.jurisdiction_code,
    s.first_year,
    case
        when exists (select 1 from coverage c where c.jurisdiction_code = l.jurisdiction_code
            and c.account_name = l.account_name and c.fiscal_year = s.first_year - 1) then 'confirmed'
        else 'before_coverage'
    end as first_year_kind,
    case when s.last_year = b.last_covered then null else s.last_year end as last_year,
    case
        when s.last_year = b.last_covered then 'latest'
        when exists (select 1 from coverage c where c.jurisdiction_code = l.jurisdiction_code
            and c.account_name = l.account_name and c.fiscal_year = s.last_year + 1) then 'confirmed'
        else 'unknown'
    end as last_year_kind,
    p.parent_project_id
from latest l
join spans s using (project_id)
join bounds b using (jurisdiction_code, account_name)
left join parents p using (project_id)
