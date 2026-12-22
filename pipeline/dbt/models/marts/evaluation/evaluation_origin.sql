select origin_id,
    {{ content_id("['evaluation', jurisdiction_code, fiscal_year::varchar]") }} as evaluation_id,
    jurisdiction_code, fiscal_year, title, url, landing_url, sha256
from {{ source('project', 'project_origin') }}
