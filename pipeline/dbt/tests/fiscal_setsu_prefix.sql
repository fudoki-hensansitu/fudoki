-- depends_on: {{ ref('setsu_master') }}
select 'cut_name' as failure
where coalesce({{ fiscal_setsu_prefix_ids("'負担金補助及'", 2025) }}, []) <> ['setsu-18']
   or coalesce({{ fiscal_setsu_prefix_ids("'職員手当'", 2025) }}, []) <> ['setsu-03']
   or coalesce({{ fiscal_setsu_prefix_ids("'共済'", 2025) }}, []) <> ['setsu-04']
   or coalesce(len({{ fiscal_setsu_prefix_ids("'報'", 2025) }}), 0) <> 0
   or coalesce(len({{ fiscal_setsu_prefix_ids("'給'", 2025) }}), 0) <> 0
   or coalesce(len({{ fiscal_setsu_prefix_ids("'給料手当'", 2025) }}), 0) <> 0
   or coalesce({{ fiscal_setsu_prefix_ids("'旅費'", 2019) }}, []) <> ['setsu-09-2019']
   or coalesce({{ fiscal_setsu_prefix_ids("'旅費'", 2025) }}, []) <> ['setsu-08']
