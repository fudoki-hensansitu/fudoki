select link_id, expenditure_id, origin_id
from {{ ref('expenditure_origin_link') }}
