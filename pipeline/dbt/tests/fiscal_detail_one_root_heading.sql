select subject_id, breakdown, count(distinct source_heading) as headings
from {{ ref('expenditure_detail') }}
where depth = 1
group by 1, 2
having count(distinct source_heading) > 1
