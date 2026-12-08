select project_year_id, project_id, fiscal_year,
    initial_expenditure_detail_id, settlement_expenditure_detail_id
from {{ ref('int_project__years') }}
