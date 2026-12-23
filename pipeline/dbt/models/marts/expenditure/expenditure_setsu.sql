select expenditure_setsu_id, label as name
from {{ ref('setsu_master') }}
