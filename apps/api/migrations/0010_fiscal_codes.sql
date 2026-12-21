drop table if exists "sync_state";
update "expenditure_subject" set "level" = case "level" when '款' then 'kan' when '項' then 'kou' when '目' then 'moku' end where "level" in ('款', '項', '目');
update "expenditure_subject" set "cofog_status" = 'out_of_scope' where "cofog_status" = 'out-of-scope';
update "revenue_subject" set "level" = case "level" when '款' then 'kan' when '項' then 'kou' when '目' then 'moku' end where "level" in ('款', '項', '目');
update "fiscal_revenue_category" set "category" = case "category" when 'まちの税' then 'local_tax' when '国・都道府県から配られるお金' then 'general_grant' when '国・都道府県の支出金' then 'specific_grant' when '借入れ' then 'borrowing' when 'その他' then 'other' end where "category" in ('まちの税', '国・都道府県から配られるお金', '国・都道府県の支出金', '借入れ', 'その他');
