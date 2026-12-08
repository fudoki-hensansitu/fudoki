select distinct sha256(to_json([expenditure_id, origin_id])) as link_id, expenditure_id, origin_id
from (
    select expenditure_id, origin_id from {{ ref('expenditure_subject') }}
    union
    select expenditure_id, origin_id from {{ ref('expenditure_detail') }}
)
