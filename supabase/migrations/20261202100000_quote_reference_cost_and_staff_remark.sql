-- Quote reference list needs a billable HKD cost, and staff flags must survive
-- save_bwf_quote_items (it deletes and reinserts every line).
-- staff_remark is internal. Customer PDF and the client projection keep using remarks.

alter table public.bwf_quote_item
  add column if not exists staff_remark text,
  add column if not exists staff_remark_flag text;

alter table public.bwf_quote_item
  drop constraint if exists bwf_quote_item_staff_remark_flag_check;

alter table public.bwf_quote_item
  add constraint bwf_quote_item_staff_remark_flag_check
  check (
    staff_remark_flag is null
    or staff_remark_flag in ('red', 'yellow', 'green', 'blue', 'purple')
  );

create or replace function public.save_bwf_quote_items(
  p_quote_uuid uuid,
  p_items jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  elem jsonb;
  idx int := 0;
  kept jsonb := '{}'::jsonb;
begin
  if auth.role() is distinct from 'service_role'
     and not public.bwf_has_role(array['admin', 'uploader', 'pm']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  if p_quote_uuid is null then
    raise exception 'p_quote_uuid is required' using errcode = '22023';
  end if;

  select coalesce(jsonb_object_agg(client_item_id, payload), '{}'::jsonb)
  into kept
  from (
    select distinct on (client_item_id)
      client_item_id,
      jsonb_build_object('remark', staff_remark, 'flag', staff_remark_flag) as payload
    from public.bwf_quote_item
    where quote_uuid = p_quote_uuid
      and client_item_id is not null
      and btrim(client_item_id) <> ''
    order by client_item_id
  ) as previous_notes;

  delete from public.bwf_quote_item where quote_uuid = p_quote_uuid;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return;
  end if;

  for elem in select value from jsonb_array_elements(p_items)
  loop
    insert into public.bwf_quote_item (
      quote_uuid,
      sort_order,
      client_item_id,
      name,
      image,
      reference_image,
      remarks_image,
      unit_price,
      quantity,
      unit,
      cost_price,
      exchange_rate,
      hkd_cost_price,
      category,
      material,
      color,
      remarks,
      dimension_l_mm,
      dimension_w_mm,
      dimension_h_mm,
      dimension_mode,
      delivery_term_name,
      factory_name,
      factory_from_catalog,
      is_custom_term,
      is_optional,
      is_section_title,
      sku,
      hide_in_pdf,
      product_id,
      product_category_id,
      staff_remark,
      staff_remark_flag
    ) values (
      p_quote_uuid,
      coalesce((elem->>'sort_order')::int, idx),
      nullif(elem->>'client_item_id', ''),
      coalesce(elem->>'name', ''),
      coalesce(elem->>'image', ''),
      nullif(elem->>'reference_image', ''),
      nullif(elem->>'remarks_image', ''),
      coalesce((elem->>'unit_price')::numeric, 0),
      coalesce((elem->>'quantity')::numeric, 1),
      nullif(elem->>'unit', ''),
      case when elem ? 'cost_price' and elem->>'cost_price' is not null and elem->>'cost_price' <> ''
        then (elem->>'cost_price')::numeric else null end,
      case when elem ? 'exchange_rate' and elem->>'exchange_rate' is not null and elem->>'exchange_rate' <> ''
        then (elem->>'exchange_rate')::numeric else null end,
      case when elem ? 'hkd_cost_price' and elem->>'hkd_cost_price' is not null and elem->>'hkd_cost_price' <> ''
        then (elem->>'hkd_cost_price')::numeric else null end,
      nullif(elem->>'category', ''),
      nullif(elem->>'material', ''),
      nullif(elem->>'color', ''),
      elem->>'remarks',
      nullif(btrim(elem->>'dimension_l_mm'), ''),
      nullif(btrim(elem->>'dimension_w_mm'), ''),
      nullif(btrim(elem->>'dimension_h_mm'), ''),
      coalesce(nullif(elem->>'dimension_mode', ''), 'lwh'),
      nullif(elem->>'delivery_term_name', ''),
      nullif(elem->>'factory_name', ''),
      coalesce((elem->>'factory_from_catalog')::boolean, false),
      coalesce((elem->>'is_custom_term')::boolean, false),
      coalesce((elem->>'is_optional')::boolean, false),
      coalesce((elem->>'is_section_title')::boolean, false),
      nullif(btrim(elem->>'sku'), ''),
      coalesce((elem->>'hide_in_pdf')::boolean, false),
      nullif(coalesce(elem->>'product_id', elem->>'productId'), ''),
      nullif(coalesce(elem->>'product_category_id', elem->>'productCategoryId'), '')::uuid,
      case
        when elem ? 'staff_remark' then nullif(btrim(elem->>'staff_remark'), '')
        else kept -> coalesce(elem->>'client_item_id', '') ->> 'remark'
      end,
      case
        when elem ? 'staff_remark_flag' then
          case
            when elem->>'staff_remark_flag' in ('red', 'yellow', 'green', 'blue', 'purple')
              then elem->>'staff_remark_flag'
            else null
          end
        else kept -> coalesce(elem->>'client_item_id', '') ->> 'flag'
      end
    );
    idx := idx + 1;
  end loop;
end;
$$;

drop function if exists public.fds_quote_reference_index();

create function public.fds_quote_reference_index()
returns table (
  id uuid,
  quote_id text,
  version text,
  total_amount numeric,
  created_at timestamptz,
  bwf_pitching_id uuid,
  industries text[],
  scopes text[],
  grades text[],
  work_period text,
  item_count integer,
  sized_item_count integer,
  size_lt_1200 integer,
  size_1200_1600 integer,
  size_1600_2000 integer,
  size_ge_2000 integer,
  item_traits text[],
  total_hkd_cost numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.bwf_has_role(array['admin', 'uploader', 'pm']) then
    return;
  end if;

  return query
  with latest as (
    select distinct on (q.quote_id)
      q.id,
      q.quote_id,
      q.version,
      q.total_amount,
      q.created_at,
      q.bwf_pitching_id,
      q.project_data
    from public.bwf_quote q
    where q.quote_id is not null
      and btrim(q.quote_id) <> ''
      and coalesce(q.status, '') <> '回收桶'
    order by q.quote_id,
      case
        when btrim(q.version) ~* '^v[0-9]+\.[0-9]+$'
          then split_part(substr(btrim(q.version), 2), '.', 2)::numeric
        when btrim(q.version) ~* '^v[0-9]+$'
          then substr(btrim(q.version), 2)::numeric
        else 0
      end desc,
      q.created_at desc nulls last,
      q.id desc
  ),
  lines as (
    select
      i.quote_uuid,
      (
        select max(token[1]::numeric)
        from regexp_matches(
          concat_ws(
            ' ',
            nullif(btrim(i.dimension_l_mm), ''),
            nullif(btrim(i.dimension_w_mm), ''),
            nullif(btrim(i.dimension_h_mm), '')
          ),
          '[0-9]+(?:[.][0-9]+)?',
          'g'
        ) as token_row(token)
      ) as side
    from public.bwf_quote_item i
    join latest on latest.id = i.quote_uuid
    where coalesce(i.is_section_title, false) = false
      and coalesce(i.is_custom_term, false) = false
  ),
  sized as (
    select
      lines.quote_uuid,
      count(*)::integer as item_count,
      count(*) filter (where lines.side is not null)::integer as sized_item_count,
      count(*) filter (where lines.side is not null and lines.side < 1200)::integer as size_lt_1200,
      count(*) filter (where lines.side is not null and lines.side >= 1200 and lines.side < 1600)::integer as size_1200_1600,
      count(*) filter (where lines.side is not null and lines.side >= 1600 and lines.side < 2000)::integer as size_1600_2000,
      count(*) filter (where lines.side is not null and lines.side >= 2000)::integer as size_ge_2000
    from lines
    group by lines.quote_uuid
  ),
  costs as (
    select
      i.quote_uuid,
      sum(
        case
          when coalesce(i.is_optional, false) or coalesce(i.is_section_title, false) then 0
          when i.hkd_cost_price is null then 0
          else ceil(i.hkd_cost_price) * coalesce(i.quantity, 0)
        end
      ) as total_hkd_cost,
      count(*) filter (
        where i.hkd_cost_price is not null
          and coalesce(i.is_optional, false) = false
          and coalesce(i.is_section_title, false) = false
      )::integer as costed_lines
    from public.bwf_quote_item i
    join latest on latest.id = i.quote_uuid
    group by i.quote_uuid
  ),
  traits as (
    select
      i.quote_uuid,
      coalesce(array_agg(distinct
        btrim(c.level2) || E'\x1f' ||
        array_to_string(coalesce(i.color_tags, '{}'::text[]), '|') || E'\x1f' ||
        array_to_string(coalesce(i.material_tags, '{}'::text[]), '|')
      ), '{}'::text[]) as item_traits
    from public.bwf_quote_item i
    join latest on latest.id = i.quote_uuid
    join public.product_category c on c.id = i.product_category_id
    where coalesce(i.is_section_title, false) = false
      and coalesce(i.is_custom_term, false) = false
      and (
        coalesce(i.unit_price, 0) > 0
        or i.product_id is not null
        or cardinality(i.material_tags) > 0
        or concat_ws(' ', i.dimension_l_mm, i.dimension_w_mm, i.dimension_h_mm) ~ '[1-9]'
      )
    group by i.quote_uuid
  )
  select
    latest.id,
    latest.quote_id,
    latest.version,
    latest.total_amount,
    latest.created_at,
    latest.bwf_pitching_id,
    coalesce((
      select array_agg(btrim(val) order by ord)
      from jsonb_array_elements_text(
        case
          when jsonb_typeof(latest.project_data #> '{formData,clientIndustry}') = 'array'
            then latest.project_data #> '{formData,clientIndustry}'
          else '[]'::jsonb
        end
      ) with ordinality as industry_row(val, ord)
      where btrim(val) <> ''
    ), '{}'::text[]) as industries,
    coalesce((
      select array_agg(btrim(val) order by ord)
      from jsonb_array_elements_text(
        case
          when jsonb_typeof(latest.project_data #> '{formData,serviceScope}') = 'array'
            then latest.project_data #> '{formData,serviceScope}'
          else '[]'::jsonb
        end
      ) with ordinality as scope_row(val, ord)
      where btrim(val) <> ''
    ), '{}'::text[]) as scopes,
    coalesce((
      select array_agg(btrim(val) order by ord)
      from jsonb_array_elements_text(
        case
          when jsonb_typeof(latest.project_data #> '{formData,quotationType}') = 'array'
            then latest.project_data #> '{formData,quotationType}'
          else '[]'::jsonb
        end
      ) with ordinality as grade_row(val, ord)
      where btrim(val) <> ''
    ), '{}'::text[]) as grades,
    nullif(btrim(latest.project_data #>> '{formData,workPeriod}'), '') as work_period,
    sized.item_count,
    sized.sized_item_count,
    sized.size_lt_1200,
    sized.size_1200_1600,
    sized.size_1600_2000,
    sized.size_ge_2000,
    coalesce(traits.item_traits, '{}'::text[]) as item_traits,
    case
      when coalesce(costs.costed_lines, 0) = 0 then null
      else costs.total_hkd_cost
    end as total_hkd_cost
  from latest
  join sized on sized.quote_uuid = latest.id
  left join traits on traits.quote_uuid = latest.id
  left join costs on costs.quote_uuid = latest.id
  where sized.item_count > 0
  order by latest.created_at desc nulls last, latest.id desc;
end;
$$;

revoke all on function public.fds_quote_reference_index() from public, anon;
grant execute on function public.fds_quote_reference_index() to authenticated, service_role;

notify pgrst, 'reload schema';
