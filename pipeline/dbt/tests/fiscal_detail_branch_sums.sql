{{ config(severity='warn') }}
with s as (
    select s.subject_id, s.amount_yen, e.jurisdiction_code, sp.is_leaf
    from {{ ref('expenditure_subject') }} s
    join {{ ref('expenditure') }} e using (expenditure_id)
    join {{ ref('int_fiscal__subject_path') }} sp using (subject_id)
),
branch as (
    select d.subject_id, d.breakdown, sum(d.amount_yen) as amount, count(*) filter (where d.amount_yen is null) as missing
    from {{ ref('expenditure_detail') }} d
    join s using (subject_id)
    where d.depth = 1 and s.is_leaf
    group by all
)
select b.subject_id, b.breakdown, s.jurisdiction_code, s.amount_yen as expected, b.amount as actual
from branch b join s using (subject_id)
where b.missing = 0 and s.amount_yen is not null and s.amount_yen <> b.amount
