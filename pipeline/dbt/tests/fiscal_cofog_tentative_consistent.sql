select rule_id from {{ ref('cofog_rules') }}
where coalesce(tentative, false) and status <> 'assigned'
