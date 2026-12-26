with recursive subject_axes as (
    select source_table_key, min(axis_header) as subject_axis
    from {{ ref('stg_fiscal__nodes') }}
    where level_header = '款'
    group by source_table_key
) , mapped_nodes as (
    select n.*, t.jurisdiction_code, t.fiscal_year, t.document_kind, t.direction, t.account_name, t.division, t.origin_id,
        am.table_id is not null as is_amendment,
        case when s.subject_axis is null
             then error('No subject axis (no 款 nodes): ' || n.source_table_key)
             when n.level_header in ('款', '項', '目') and n.axis_header <> s.subject_axis
             then error('Subject level outside the subject axis: ' || n.source_table_key || '/' || n.node_key)
             when n.axis_header = s.subject_axis and n.depth in (1, 2, 3)
                  and n.level_header is not null and n.level_header not in ('款', '項', '目')
             then error('Subject level disagrees with depth: ' || n.source_table_key || '/' || n.node_key)
             when n.level_header in ('款', '項', '目') then n.level_header
             when n.axis_header = s.subject_axis and n.depth = 1 then '款'
             when n.axis_header = s.subject_axis and n.depth = 2 then '項'
             when n.axis_header = s.subject_axis and n.depth = 3 then '目'
             when n.axis_header = s.subject_axis and n.depth > 3
             then error('Subject axis deeper than 目: ' || n.source_table_key || '/' || n.node_key)
             when n.level_header is not null then n.level_header
             else '内訳' || n.depth::varchar end as node_kind,
        {{ fiscal_name('n.name_text') }} as name
    from {{ ref('stg_fiscal__nodes') }} n
    join {{ source('fiscal_metadata', 'tables') }} t using (source_table_key)
    left join subject_axes s using (source_table_key)
    left join {{ ref('fiscal_budget_amendment') }} am
        on am.jurisdiction_code = t.jurisdiction_code and am.fiscal_year = t.fiscal_year
        and am.document_kind = t.document_kind and am.table_id = t.table_id and t.direction = 'expenditure'
    where t.document_kind in ('settlement', 'initial')
      and n.axis_header <> '注記'
), checked_nodes as (
    select * from mapped_nodes
), mapped_amounts as (
    select a.*, n.document_kind as document_kind,
        case n.document_kind when 'initial' then 'approved' else 'executed' end as target_phase,
        case when m.header is not null then m.phase
             when starts_with(a.header_path, n.axis_header || '/')
                  and split_part(a.header_path, '/', -1) = n.level_header then axis_map.phase
             when {{ fiscal_year_notation("split_part(a.header_path, '/', -1)") }}
             then null
             else null end as amount_role,
        a.amount * case a.unit_text when '円' then 1 when '千円' then 1000
                       else error('Unsupported amount unit: ' || coalesce(a.unit_text, 'NULL')) end as amount_yen
    from {{ ref('stg_fiscal__amounts') }} a
    join checked_nodes n using (source_table_key, node_key)
    left join lateral (
        select header, phase from {{ ref('fiscal_amount_map') }} m
        where coalesce(m.document_kind, '') in ('', n.document_kind)
          and {{ trim_cell('m.header') }} in (a.header_path, split_part(a.header_path, '/', -1))
        order by (m.document_kind = n.document_kind) desc nulls last,
                 ({{ trim_cell('m.header') }} = a.header_path) desc
        limit 1
    ) m on true
    left join {{ ref('fiscal_amount_map') }} axis_map
      on axis_map.document_kind = n.document_kind and {{ trim_cell('axis_map.header') }} = n.axis_header
),
selected_amounts as (
    select source_table_key, node_key,
        sum(amount_yen) filter (where amount_role = target_phase)::bigint as amount_yen,
        sum(amount_yen) filter (where amount_role = 'proposed')::bigint as proposed_yen,
        case when count(*) filter (where amount_role = target_phase)
                  = count(physical_page) filter (where amount_role = target_phase)
             then min(physical_page) filter (where amount_role = target_phase) end as amount_source_page,
        case when count(*) filter (where amount_role = target_phase) = 1
              and count(x0) filter (where amount_role = target_phase and physical_page is not null)
                + count(y0) filter (where amount_role = target_phase and physical_page is not null)
                + count(x1) filter (where amount_role = target_phase and physical_page is not null)
                + count(y1) filter (where amount_role = target_phase and physical_page is not null) = 4
             then min(x0) filter (where amount_role = target_phase and physical_page is not null) end as amount_source_x0,
        case when count(*) filter (where amount_role = target_phase) = 1
              and count(x0) filter (where amount_role = target_phase and physical_page is not null)
                + count(y0) filter (where amount_role = target_phase and physical_page is not null)
                + count(x1) filter (where amount_role = target_phase and physical_page is not null)
                + count(y1) filter (where amount_role = target_phase and physical_page is not null) = 4
             then min(y0) filter (where amount_role = target_phase and physical_page is not null) end as amount_source_y0,
        case when count(*) filter (where amount_role = target_phase) = 1
              and count(x0) filter (where amount_role = target_phase and physical_page is not null)
                + count(y0) filter (where amount_role = target_phase and physical_page is not null)
                + count(x1) filter (where amount_role = target_phase and physical_page is not null)
                + count(y1) filter (where amount_role = target_phase and physical_page is not null) = 4
             then min(x1) filter (where amount_role = target_phase and physical_page is not null) end as amount_source_x1,
        case when count(*) filter (where amount_role = target_phase) = 1
              and count(x0) filter (where amount_role = target_phase and physical_page is not null)
                + count(y0) filter (where amount_role = target_phase and physical_page is not null)
                + count(x1) filter (where amount_role = target_phase and physical_page is not null)
                + count(y1) filter (where amount_role = target_phase and physical_page is not null) = 4
             then min(y1) filter (where amount_role = target_phase and physical_page is not null) end as amount_source_y1
    from mapped_amounts group by source_table_key, node_key, document_kind
), amounts_checked as (
    select n.* replace (case when coalesce(n.name, '') = '' then coalesce(f.name, n.name) else n.name end as name,
                        case when n.node_kind = '款' and coalesce(n.code_text, '') = '' then coalesce(c.kan_code, n.code_text)
                             else n.code_text end as code_text),
        a.amount_yen, a.proposed_yen, a.amount_source_page,
        a.amount_source_x0, a.amount_source_y0, a.amount_source_x1, a.amount_source_y1
    from checked_nodes n left join selected_amounts a using (source_table_key, node_key)
    left join checked_nodes p
      on n.node_kind = '項' and p.source_table_key = n.source_table_key and p.node_key = n.parent_node_key
    left join {{ ref('fiscal_subject_name_fill') }} f
      on n.direction = 'expenditure' and coalesce(n.name, '') = '' and f.jurisdiction_code = n.jurisdiction_code and f.fiscal_year = n.fiscal_year
     and f.document_kind = n.document_kind and f.account_name = n.account_name and f.node_kind = n.node_kind
     and f.kan_code = case n.node_kind when '款' then n.code_text else p.code_text end
     and coalesce(f.kou_code, '') = case n.node_kind when '項' then n.code_text else '' end
    left join {{ ref('fiscal_kan_code_fill') }} c
      on c.direction = n.direction and n.node_kind = '款' and coalesce(n.code_text, '') = '' and c.jurisdiction_code = n.jurisdiction_code
     and c.fiscal_year = n.fiscal_year and c.document_kind = n.document_kind and c.account_name = n.account_name
     and c.kan_name = n.name
), hierarchy as (
    select n.*, n.code_text as kan_code, null::varchar as kou_code, null::varchar as moku_code,
        n.name as kan_name, null::varchar as kou_name, n.axis_header as subject_axis, false as under_subject,
        [n.node_key] as visited
    from amounts_checked n where n.parent_node_key is null
    union all
    select n.*, h.kan_code,
        case when n.node_kind = '項' and n.axis_header = h.subject_axis then n.code_text else h.kou_code end,
        case when n.node_kind = '目' and n.axis_header = h.subject_axis then n.code_text else h.moku_code end,
        h.kan_name, case when n.node_kind = '項' and n.axis_header = h.subject_axis then n.name else h.kou_name end,
        h.subject_axis, h.axis_header = h.subject_axis, list_append(h.visited, n.node_key)
    from amounts_checked n join hierarchy h
      on n.source_table_key = h.source_table_key and n.parent_node_key = h.node_key
    where not list_contains(h.visited, n.node_key)
), siblings as (
    select * exclude (visited, under_subject, sibling_scope),
        row_number() over sibling as sibling_ordinal, count(*) over sibling_group as sibling_count
    from (
        select *, case when under_subject and axis_header <> subject_axis and coalesce(moku_code, kou_code) is not null
                            and (amount_yen is not null or physical_page > min(physical_page) over (partition by source_table_key))
                       then to_json([jurisdiction_code, fiscal_year::varchar, document_kind, direction, account_name, division,
                                     coalesce(kan_code, 'name:' || kan_name), kou_code, moku_code])::varchar
                       else to_json([source_table_key, parent_node_key])::varchar end as sibling_scope
        from hierarchy
    )
    window sibling_group as (partition by sibling_scope, axis_header, node_kind, code_text, name, department_text),
        sibling as (sibling_group order by origin_id, physical_page, y0, x0, node_key)
), keyed as (
    select n.*, case when k.jurisdiction_code is not null or n.kan_code is null then 'name:' || n.kan_name
                     else n.kan_code end as kan_key,
        case when kk.jurisdiction_code is not null or n.kou_code is null then 'name:' || n.kou_name
             else n.kou_code end as kou_key
    from siblings n
    left join {{ ref('fiscal_kan_name_identity') }} k
      on n.direction = 'expenditure' and k.jurisdiction_code = n.jurisdiction_code and k.fiscal_year = n.fiscal_year
     and k.account_name = n.account_name
    left join {{ ref('fiscal_kou_name_identity') }} kk
      on kk.jurisdiction_code = n.jurisdiction_code and kk.fiscal_year = n.fiscal_year
     and kk.account_name = n.account_name
), identified as (
    select n.* exclude (kan_key, kou_key),
        sha256(to_json({{ fiscal_subject_key('') }})) as node_id,
        null::varchar as parent_node_id
    from keyed n where parent_node_key is null
    union all
    select n.* exclude (kan_key, kou_key),
        case when n.axis_header = n.subject_axis and n.node_kind = '款'
             then sha256(to_json({{ fiscal_subject_key('n.') }}))
             when n.axis_header = n.subject_axis and n.node_kind = '項' and n.kou_key is not null
             then sha256(to_json({{ fiscal_subject_key('n.') }}))
             when n.axis_header = n.subject_axis and n.node_kind = '目' and n.moku_code is not null
             then sha256(to_json({{ fiscal_subject_key('n.') }}))
             when n.department_text is null
             then sha256(to_json([p.node_id, n.axis_header, n.node_kind, n.code_text, n.name,
                 case when n.sibling_count > 1 then n.sibling_ordinal::varchar end]))
             else sha256(to_json([p.node_id, n.axis_header, n.node_kind, n.code_text, n.name,
                 case when n.sibling_count > 1 then n.sibling_ordinal::varchar end, n.department_text])) end,
        p.node_id
    from keyed n join identified p
      on n.source_table_key = p.source_table_key and n.parent_node_key = p.node_key
)
select * from identified
