with rows as (
    select *, string_split_regex(paren_text, '[、・,，]') as paren_parts
    from (select *, nullif(regexp_extract(name, '[(（]([^()（）0-9０-９]*)[)）]\s*$', 1), '') as paren_text
        from {{ ref('int_fiscal__expenditure_rows') }})
),
subjects as (select * from {{ ref('expenditure_subject') }})
select r.row_id as detail_id,
    {{ uuid5('r.node_id') }} as node_key,
    case when r.depth > 1 then p.row_id end as parent_detail_id,
    r.subject_row_id as subject_id,
    {{ expenditure_id('r.') }} as expenditure_id,
    {{ detail_breakdown('r.breakdown') }} as breakdown,
    r.source_heading,
    r.node_kind,
    r.depth,
    r.code,
    r.name,
    nullif(trim(coalesce(r.department, nullif(regexp_extract(r.name, '【([^】]+)】[^【】]*$', 1), ''),
        nullif(regexp_extract(r.name, '\[([^\[\]0-9０-９]*(課|部|局|室|所|係|センター|委員会|館))\]\s*$', 1), ''),
        case when list_bool_and(list_transform(r.paren_parts, lambda p: length(p) >= 3
                and regexp_matches(p, '(課|部|局|室|所|係|担当|センター|委員会|館)(〔[^〔〕]+〕)?$')
                and not regexp_matches(p, '(東|西|南|北|上)部$')))
            and list_bool_or(list_transform(r.paren_parts, lambda p: regexp_matches(p, '(課|部|局|担当)(〔[^〔〕]+〕)?$')))
            then r.paren_text end)), '') as department,
    r.amount_yen,
    case when r.breakdown = '節' then r.expenditure_setsu_id end as expenditure_setsu_id,
    r.is_interfund_transfer,
    r.interfund_transfer_to,
    r.origin_id
from rows r
join subjects s on s.subject_id = r.subject_row_id
left join rows p on p.node_id = r.parent_node_id and p.document_kind = r.document_kind
where not r.is_subject_row and r.breakdown in ('事業', '節', 'その他')
