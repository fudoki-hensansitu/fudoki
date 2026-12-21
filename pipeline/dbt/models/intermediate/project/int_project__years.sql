with lines as (
    select i.project_id, l.*
    from {{ ref('int_project__line_ids') }} i
    join {{ ref('int_project__lines') }} l using (detail_id)
)
select {{ content_id("['project_year', project_id, fiscal_year::varchar]") }} as project_year_id,
    project_id, any_value(jurisdiction_code) as jurisdiction_code, fiscal_year,
    coalesce(max(name) filter (where document_kind = 'initial'), max(name)) as name,
    coalesce(max(account_name) filter (where document_kind = 'initial'), max(account_name)) as account_name,
    nullif(coalesce(max(kan_name) filter (where document_kind = 'initial'), max(kan_name)), '') as kan_name,
    nullif(coalesce(max(kou_name) filter (where document_kind = 'initial'), max(kou_name)), '') as kou_name,
    nullif(coalesce(max(moku_name) filter (where document_kind = 'initial'), max(moku_name)), '') as moku_name,
    max(detail_id) filter (where document_kind = 'initial') as initial_expenditure_detail_id,
    max(detail_id) filter (where document_kind = 'settlement') as settlement_expenditure_detail_id,
    max(subject_id) filter (where document_kind = 'initial') as initial_expenditure_subject_id,
    max(subject_id) filter (where document_kind = 'settlement') as settlement_expenditure_subject_id,
    max(amount_yen) filter (where document_kind = 'initial') as budget_yen,
    max(amount_yen) filter (where document_kind = 'settlement') as settled_yen
from lines
group by project_id, fiscal_year
