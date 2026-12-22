with numbered as (
    select s.*, t.jurisdiction_code, t.fiscal_year, t.document_kind, t.origin_id, t.amount_unit
    from {{ ref('stg_fiscal__csv_revenue') }} s
    join {{ source('fiscal_metadata', 'csv_tables') }} t using (source_table_key)
), named as (
    select s.*, t.jurisdiction_code, t.fiscal_year, t.document_kind, t.origin_id, t.amount_unit
    from {{ ref('stg_fiscal__csv_named_revenue') }} s
    join {{ source('fiscal_metadata', 'csv_tables') }} t using (source_table_key)
), cells as (
    select source_table_key, jurisdiction_code, fiscal_year, document_kind, origin_id, amount, amount_text, amount_unit, source_line_start,
        regexp_replace(account_raw, '^[0-9]+', '') as account_name,
        regexp_extract(kan_raw, '^([0-9]+)(.*)$', 1) as kan_code, regexp_extract(kan_raw, '^([0-9]+)(.*)$', 2) as kan_name,
        regexp_extract(kou_raw, '^([0-9]+)(.*)$', 1) as kou_code, regexp_extract(kou_raw, '^([0-9]+)(.*)$', 2) as kou_name,
        regexp_extract(moku_raw, '^([0-9]+)(.*)$', 1) as moku_code, regexp_extract(moku_raw, '^([0-9]+)(.*)$', 2) as moku_name,
        regexp_extract(setsu_raw, '^([0-9]+)(.*)$', 1) as setsu_code, regexp_extract(setsu_raw, '^([0-9]+)(.*)$', 2) as setsu_name,
        regexp_extract(saisetsu_raw, '^([0-9]+)(.*)$', 1) as saisetsu_code, regexp_extract(saisetsu_raw, '^([0-9]+)(.*)$', 2) as saisetsu_name,
        case when saisai_raw <> '0' then nullif(regexp_extract(saisai_raw, '^([0-9]*)(.*)$', 1), '') end as saisai_code,
        case when saisai_raw <> '0' then regexp_extract(saisai_raw, '^([0-9]*)(.*)$', 2) end as saisai_name
    from numbered
    union all
    select source_table_key, jurisdiction_code, fiscal_year, document_kind, origin_id, amount, amount_text, amount_unit, source_line_start,
        account_name, kan_code, kan_name, kou_code, kou_name, moku_code, moku_name, setsu_code, setsu_name,
        saisetsu_code, saisetsu_name, null, null
    from named
), validated as (
    select * replace (
            {{ fiscal_name('kan_name') }} as kan_name, {{ fiscal_name('kou_name') }} as kou_name, {{ fiscal_name('moku_name') }} as moku_name,
            {{ fiscal_name('setsu_name') }} as setsu_name, {{ fiscal_name('saisetsu_name') }} as saisetsu_name,
            {{ fiscal_name('saisai_name') }} as saisai_name),
        case when coalesce(account_name, '') = '' or len(list_filter([kan_code, kou_code, moku_code, setsu_code, saisetsu_code],
                lambda c: not regexp_full_match(coalesce(c, ''), '^[0-9]+$'))) > 0
             then error('CSV revenue hierarchy cell without a number or account: ' || source_table_key || '/' || source_line_start)
             when len(list_filter([kan_name, kou_name, moku_name, setsu_name, saisetsu_name, coalesce(saisai_name, '-')],
                lambda c: coalesce(c, '') = '')) > 0
             then error('CSV revenue hierarchy cell without a name: ' || source_table_key || '/' || source_line_start)
             when amount is null
             then error('Unparseable CSV amount: ' || source_table_key || '/' || amount_text)
             else amount * case amount_unit when '千円' then 1000 when '円' then 1
                 else error('Unknown CSV amount unit: ' || coalesce(amount_unit, 'NULL')) end end::bigint as amount_yen
    from cells
), subjects as (
    select *,
        sha256(to_json([jurisdiction_code, fiscal_year::varchar, account_name, kan_code, null::varchar, null::varchar, 'revenue'])) as kan_id,
        sha256(to_json([jurisdiction_code, fiscal_year::varchar, account_name, kan_code, kou_code, null::varchar, 'revenue'])) as kou_id,
        sha256(to_json([jurisdiction_code, fiscal_year::varchar, account_name, kan_code, kou_code, moku_code, 'revenue'])) as moku_id
    from validated
), setsus as (
    select *, sha256(to_json([moku_id, '節', '節', setsu_code, setsu_name])) as setsu_id from subjects
), saisetsus as (
    select *, sha256(to_json([setsu_id, '節', '細節', saisetsu_code, saisetsu_name])) as saisetsu_id from setsus
), levels as (
    select *, unnest([
        {'kind': '款', 'id': kan_id, 'parent': null, 'code': kan_code, 'name': kan_name, 'is_leaf': false},
        {'kind': '項', 'id': kou_id, 'parent': kan_id, 'code': kou_code, 'name': kou_name, 'is_leaf': false},
        {'kind': '目', 'id': moku_id, 'parent': kou_id, 'code': moku_code, 'name': moku_name, 'is_leaf': false},
        {'kind': '節', 'id': setsu_id, 'parent': moku_id, 'code': setsu_code, 'name': setsu_name, 'is_leaf': false},
        {'kind': '細節', 'id': saisetsu_id, 'parent': setsu_id, 'code': saisetsu_code, 'name': saisetsu_name, 'is_leaf': saisai_name is null},
        {'kind': '細々節', 'id': sha256(to_json([saisetsu_id, '節', '細々節', saisai_code, saisai_name])), 'parent': saisetsu_id,
         'code': saisai_code, 'name': saisai_name, 'is_leaf': true}]) as node
    from saisetsus
)
select node.id as node_id, node.parent as parent_node_id, jurisdiction_code, fiscal_year, document_kind, 'revenue' as direction, account_name,
    case when node.kind in ('款', '項', '目') then '科目' else '節' end as axis,
    node.kind in ('款', '項', '目') as is_subject, node.kind as node_kind, node.code as code, node.name as name,
    sum(amount_yen)::bigint as amount_yen, bool_and(node.is_leaf) as is_leaf,
    kan_code,
    case when node.kind <> '款' then kou_code end as kou_code,
    case when node.kind not in ('款', '項') then moku_code end as moku_code,
    origin_id, min(source_line_start) as source_line,
    case when bool_and(node.is_leaf) and count(*) = 1 then min(source_line_start) end as amount_source_line
from levels
where node.name is not null
group by all
