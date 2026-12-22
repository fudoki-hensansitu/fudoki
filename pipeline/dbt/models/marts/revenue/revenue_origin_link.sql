select distinct {{ content_id("[revenue_id, origin_id]") }} as link_id, revenue_id, origin_id
from (
    select revenue_id, origin_id from {{ ref('revenue_subject') }}
    union
    select revenue_id, origin_id from {{ ref('revenue_detail') }}
)
