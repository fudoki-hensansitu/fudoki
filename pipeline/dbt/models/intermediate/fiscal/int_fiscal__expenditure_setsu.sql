with recursive setsu_nodes as (
    select node_id, parent_node_id, document_kind, fiscal_year, name, code
    from {{ ref('int_fiscal__nodes') }}
    where direction = 'expenditure' and axis = '節'
), stripped as (
    select *, {{ fiscal_setsu_strip('name') }} as stripped_name
    from setsu_nodes
), canonicalized as (
    select s.*, coalesce(v.canonical, s.stripped_name) as norm_name
    from stripped s
    left join {{ ref('setsu_name_variants') }} v
      on {{ fiscal_setsu_strip('v.variant') }} = s.stripped_name
), matched as (
    select c.*,
        (select m.expenditure_setsu_id from {{ ref('setsu_master') }} m
         where {{ fiscal_setsu_strip('m.label') }} in (c.norm_name, regexp_replace(c.norm_name, '^[0-9]+', ''))
           and c.fiscal_year >= coalesce(m.valid_from_fiscal_year, -2147483648)
           and c.fiscal_year <= coalesce(m.valid_to_fiscal_year, 2147483647)) as expenditure_setsu_id
    from canonicalized c
), by_code as (
    select m.node_id, m.document_kind, l.expenditure_setsu_id,
        {{ fiscal_char_distance(fiscal_setsu_strip('l.label'), 'm.norm_name') }} as distance
    from matched m
    join {{ ref('setsu_master') }} l
      on try_cast(l.code as integer) = try_cast(m.code as integer)
     and m.fiscal_year >= coalesce(l.valid_from_fiscal_year, -2147483648)
     and m.fiscal_year <= coalesce(l.valid_to_fiscal_year, 2147483647)
    where m.expenditure_setsu_id is null
), code_match as (
    select node_id, document_kind, count(*) as code_count,
        list(expenditure_setsu_id) filter (where distance <= 2) as code_ids,
        list(expenditure_setsu_id) as number_ids
    from by_code group by node_id, document_kind
), resolved as (
    select m.*, {{ fiscal_setsu_prefix_ids('m.norm_name', 'm.fiscal_year') }} as prefix_ids,
        c.code_ids, c.number_ids, c.code_count
    from matched m
    left join code_match c using (node_id, document_kind)
), own as (
    select node_id, parent_node_id, document_kind, name,
        case when expenditure_setsu_id is not null then expenditure_setsu_id
             when len(prefix_ids) = 1 then prefix_ids[1]
             when len(prefix_ids) > 1
             then error('Ambiguous setsu name (several legal setsu begin with it): ' || name)
             when code_count = 1 and len(code_ids) = 1 then code_ids[1]
             when regexp_matches(name, '^[(（][0-9]+[)）]') and code_count = 1 then number_ids[1]
        end as own_id,
        case when expenditure_setsu_id is not null then 'exact'
             when len(prefix_ids) = 1 then 'prefix'
             when code_count = 1 and len(code_ids) = 1 then 'code'
             when regexp_matches(name, '^[(（][0-9]+[)）]') and code_count = 1 then 'number'
        end as own_match
    from resolved
), inherited(node_id, document_kind, expenditure_setsu_id) as (
    select node_id, document_kind, own_id from own where own_id is not null
    union all
    select o.node_id, o.document_kind, i.expenditure_setsu_id
    from inherited i
    join own o on o.document_kind = i.document_kind and o.parent_node_id = i.node_id
    where o.own_id is null
)
select o.node_id, o.document_kind,
    case when o.own_id is not null then o.own_id
         when i.expenditure_setsu_id is not null then i.expenditure_setsu_id
         else error('Unknown setsu name (no legal setsu matches): ' || o.name) end as expenditure_setsu_id,
    coalesce(o.own_match, 'parent') as setsu_match
from own o
left join inherited i on o.own_id is null and i.document_kind = o.document_kind and i.node_id = o.node_id
