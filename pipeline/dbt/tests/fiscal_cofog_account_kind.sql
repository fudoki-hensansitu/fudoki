select r.rule_id, r.match_account_kind
from {{ ref('cofog_rules') }} r
where r.match_account_kind is not null and r.match_account_kind <> ''
  and r.match_account_kind not in (
      select account_kind from {{ ref('account_kind_map') }}
      where account_kind is not null and account_kind <> '')
