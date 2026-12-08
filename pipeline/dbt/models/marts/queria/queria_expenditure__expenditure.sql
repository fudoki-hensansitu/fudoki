select expenditure_id, jurisdiction_code as local_government_code, fiscal_year, document_kind, amendment_number,
    account_name, account_kind
from {{ ref('expenditure') }}
