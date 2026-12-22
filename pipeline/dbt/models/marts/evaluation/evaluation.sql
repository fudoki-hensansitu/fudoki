select distinct {{ content_id("['evaluation', jurisdiction_code, fiscal_year::varchar]") }} as evaluation_id,
    jurisdiction_code, fiscal_year
from {{ source('project', 'project_origin') }}
