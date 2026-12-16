{{ config(severity='error') }}
select 'expenditure_subject.level' as rule, subject_id as id from {{ ref('expenditure_subject') }}
where (level = 'kan') <> (parent_subject_id is null)
union all
select 'expenditure_subject.interfund', subject_id from {{ ref('expenditure_subject') }}
where interfund_transfer_to is not null and not coalesce(is_interfund_transfer, false)
union all
select 'expenditure_subject.kan_leaf', k.subject_id from {{ ref('expenditure_subject') }} k
where k.level = 'kan' and not exists (select 1 from {{ ref('expenditure_subject') }} c where c.parent_subject_id = k.subject_id)
union all
select 'expenditure_subject.moku_leaf', m.subject_id from {{ ref('expenditure_subject') }} m
where m.level = 'moku' and exists (select 1 from {{ ref('expenditure_subject') }} c where c.parent_subject_id = m.subject_id)
union all
select 'expenditure_detail.depth', detail_id from {{ ref('expenditure_detail') }}
where (depth = 1) <> (parent_detail_id is null)
union all
select 'expenditure_detail.setsu', detail_id from {{ ref('expenditure_detail') }}
where expenditure_setsu_id is not null and breakdown <> 'setsu'
union all
select 'expenditure_detail.interfund', detail_id from {{ ref('expenditure_detail') }}
where interfund_transfer_to is not null and not coalesce(is_interfund_transfer, false)
union all
select 'revenue_subject.level', subject_id from {{ ref('revenue_subject') }}
where (level = 'kan') <> (parent_subject_id is null)
union all
select 'revenue_subject.moku_leaf', m.subject_id from {{ ref('revenue_subject') }} m
where m.level = 'moku' and exists (select 1 from {{ ref('revenue_subject') }} c where c.parent_subject_id = m.subject_id)
union all
select 'revenue_detail.depth', detail_id from {{ ref('revenue_detail') }}
where (depth = 1) <> (parent_detail_id is null)
union all
select 'expenditure_location.subject', s.subject_id from {{ ref('expenditure_subject') }} s
left join {{ ref('expenditure_location') }} l on l.line_id = s.subject_id where l.line_id is null
union all
select 'expenditure_location.detail', d.detail_id from {{ ref('expenditure_detail') }} d
left join {{ ref('expenditure_location') }} l on l.line_id = d.detail_id where l.line_id is null
union all
select 'revenue_location.subject', s.subject_id from {{ ref('revenue_subject') }} s
left join {{ ref('revenue_location') }} l on l.line_id = s.subject_id where l.line_id is null
union all
select 'revenue_location.detail', d.detail_id from {{ ref('revenue_detail') }} d
left join {{ ref('revenue_location') }} l on l.line_id = d.detail_id where l.line_id is null
union all
select 'project_year.detail', project_year_id from {{ ref('project_year') }}
where initial_expenditure_detail_id is null and settlement_expenditure_detail_id is null
