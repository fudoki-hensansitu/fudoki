select jurisdiction_code, ocd_id
from {{ ref('jurisdiction') }}
where not regexp_full_match(jurisdiction_code, '[0-9]{6}')
    or (11 - (6 * substr(jurisdiction_code, 1, 1)::int + 5 * substr(jurisdiction_code, 2, 1)::int
              + 4 * substr(jurisdiction_code, 3, 1)::int + 3 * substr(jurisdiction_code, 4, 1)::int
              + 2 * substr(jurisdiction_code, 5, 1)::int) % 11) % 10 != substr(jurisdiction_code, 6, 1)::int
    or ocd_id != 'ocd-division/country:jp/prefecture:' || prefecture_code
                  || case when substr(jurisdiction_code, 3, 3) = '000' then '' else '/city:' || jurisdiction_code end
