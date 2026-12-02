-- Quote reference image search (拍立淘).
-- Vectors belong to a picture URL, not a quote line. save_bwf_quote_items
-- deletes and reinserts lines, so an item id would orphan an embedding on every save.
-- Exact scan: about 1,800 vectors. Add HNSW only after ready rows exceed 20,000.
-- pgvector lives in extensions. search_path is empty, so cosine distance must be
-- OPERATOR(extensions.<=>). A bare <=> raises "operator does not exist".

create table if not exists public.fds_quote_image_index (
  url_hash text primary key,
  image_url text not null unique,
  embedding extensions.vector(1536),
  model text,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'ready', 'failed')),
  attempts int not null default 0,
  last_error text,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.fds_quote_image_index enable row level security;
revoke all on public.fds_quote_image_index from public, anon, authenticated;
grant all on public.fds_quote_image_index to service_role;

create index if not exists fds_quote_image_index_queue_idx
  on public.fds_quote_image_index (status, attempts, created_at)
  where status <> 'ready';

create index if not exists bwf_quote_item_image_idx
  on public.bwf_quote_item (image)
  where starts_with(image, 'http');

create index if not exists bwf_quote_item_reference_image_idx
  on public.bwf_quote_item (reference_image)
  where starts_with(reference_image, 'http');

-- Same version ordering as fds_quote_reference_index. security_invoker so the
-- view itself does not bypass RLS; security definer RPCs still read it as owner.
create or replace view public.fds_latest_quote_versions
with (security_invoker = true) as
select distinct on (q.quote_id)
  q.id,
  q.quote_id,
  q.version,
  q.created_at,
  q.total_amount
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
  q.id desc;

revoke all on public.fds_latest_quote_versions from public, anon, authenticated;
grant select on public.fds_latest_quote_versions to service_role;

create or replace function public.fds_quote_image_enqueue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.fds_quote_image_index (url_hash, image_url)
  select encode(sha256(convert_to(v.url, 'UTF8')), 'hex'), v.url
  from (
    select new.image as url
    union all
    select new.reference_image as url
  ) v
  where v.url is not null
    and v.url like 'http%'
  on conflict (url_hash) do nothing;
  return null;
end;
$$;

drop trigger if exists trg_fds_quote_image_enqueue on public.bwf_quote_item;
create trigger trg_fds_quote_image_enqueue
after insert or update of image, reference_image on public.bwf_quote_item
for each row
execute function public.fds_quote_image_enqueue();

revoke all on function public.fds_quote_image_enqueue() from public, anon;
grant execute on function public.fds_quote_image_enqueue() to authenticated, service_role;

create or replace function public.fds_quote_image_claim(p_limit int default 8)
returns table (url_hash text, image_url text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  v_limit := least(32, greatest(1, coalesce(p_limit, 8)));

  return query
  with picked as (
    select i.url_hash
    from public.fds_quote_image_index i
    where i.status = 'pending'
       or (i.status = 'processing' and i.claimed_at < now() - interval '10 minutes')
       or (i.status = 'failed' and i.attempts < 3)
    order by i.attempts, i.created_at
    limit v_limit
    for update skip locked
  )
  update public.fds_quote_image_index i
  set status = 'processing',
      claimed_at = now(),
      attempts = i.attempts + 1,
      updated_at = now()
  from picked
  where i.url_hash = picked.url_hash
  returning i.url_hash, i.image_url;
end;
$$;

revoke all on function public.fds_quote_image_claim(int) from public, anon, authenticated;
grant execute on function public.fds_quote_image_claim(int) to service_role;

create or replace function public.fds_quote_image_upsert(
  p_url_hash text,
  p_values float8[],
  p_model text,
  p_status text default 'ready',
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated int;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  if p_status is null or p_status not in ('pending', 'processing', 'ready', 'failed') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  if p_status = 'ready' and (p_values is null or cardinality(p_values) <> 1536) then
    raise exception 'embedding_dimension' using errcode = '22023';
  end if;

  update public.fds_quote_image_index
  set embedding = case
        when p_status = 'ready' then p_values::extensions.vector
        else embedding
      end,
      model = case
        when p_status = 'ready' then coalesce(nullif(btrim(p_model), ''), 'gemini-embedding-2')
        else model
      end,
      status = p_status,
      last_error = case
        when p_status = 'ready' then null
        when p_error is null then last_error
        else left(p_error, 500)
      end,
      attempts = case
        when p_status = 'failed'
         and coalesce(p_error, '') ~ '^(host_not_allowed|not_found|unsupported_image|too_large|empty_image|invalid_url|embed_dimension)($|:)'
          then greatest(attempts, 3)
        else attempts
      end,
      claimed_at = null,
      updated_at = now()
  where url_hash = p_url_hash;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.fds_quote_image_upsert(text, float8[], text, text, text) from public, anon, authenticated;
grant execute on function public.fds_quote_image_upsert(text, float8[], text, text, text) to service_role;

create or replace function public.fds_match_quote_reference_images(
  p_values float8[],
  p_limit int default 150
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_vec extensions.vector;
  v_limit int;
  v_indexed int;
  v_pending int;
  v_quotes jsonb;
begin
  if not public.bwf_has_role(array['admin', 'uploader', 'pm']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  if p_values is null or cardinality(p_values) is distinct from 1536 then
    raise exception 'embedding_dimension' using errcode = '22023';
  end if;

  v_limit := least(300, greatest(1, coalesce(p_limit, 150)));
  v_vec := p_values::extensions.vector;

  select
    count(*) filter (where status = 'ready')::int,
    count(*) filter (where status in ('pending', 'processing'))::int
  into v_indexed, v_pending
  from public.fds_quote_image_index;

  with nearest as (
    select
      image_url,
      1 - (embedding operator(extensions.<=>) v_vec) as similarity
    from public.fds_quote_image_index
    where status = 'ready'
      and embedding is not null
  ),
  primary_hits as (
    select
      i.quote_uuid,
      i.id as line_id,
      coalesce(nullif(btrim(i.client_item_id), ''), i.id::text) as item_id,
      i.name,
      n.image_url,
      'primary'::text as role,
      n.similarity
    from nearest n
    join public.bwf_quote_item i on i.image = n.image_url
    join public.fds_latest_quote_versions l on l.id = i.quote_uuid
    where not coalesce(i.is_section_title, false)
      and not coalesce(i.is_custom_term, false)
      and n.similarity = n.similarity
  ),
  reference_hits as (
    select
      i.quote_uuid,
      i.id as line_id,
      coalesce(nullif(btrim(i.client_item_id), ''), i.id::text) as item_id,
      i.name,
      n.image_url,
      'reference'::text as role,
      n.similarity
    from nearest n
    join public.bwf_quote_item i on i.reference_image = n.image_url
    join public.fds_latest_quote_versions l on l.id = i.quote_uuid
    where not coalesce(i.is_section_title, false)
      and not coalesce(i.is_custom_term, false)
      and n.similarity = n.similarity
  ),
  hits as (
    select * from primary_hits
    union all
    select * from reference_hits
  ),
  ranked_quotes as (
    select quote_uuid, max(similarity) as similarity
    from hits
    group by quote_uuid
    order by max(similarity) desc
    limit v_limit
  ),
  best_lines as (
    select quote_uuid, line_id, item_id, name, image_url, role, similarity
    from (
      select
        h.quote_uuid,
        h.line_id,
        h.item_id,
        h.name,
        h.image_url,
        h.role,
        h.similarity,
        row_number() over (
          partition by h.quote_uuid, h.line_id
          order by h.similarity desc, h.role
        ) as line_rank
      from hits h
      join ranked_quotes r on r.quote_uuid = h.quote_uuid
    ) lines
    where line_rank = 1
  ),
  top_matches as (
    select quote_uuid, item_id, name, image_url, role, similarity
    from (
      select
        b.*,
        row_number() over (
          partition by b.quote_uuid
          order by b.similarity desc, b.line_id
        ) as quote_rank
      from best_lines b
    ) ranked
    where quote_rank <= 3
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'quote_uuid', r.quote_uuid,
        'similarity', round(r.similarity::numeric, 4),
        'matches', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'item_id', m.item_id,
              'name', m.name,
              'role', m.role,
              'image_url', m.image_url,
              'similarity', round(m.similarity::numeric, 4)
            )
            order by m.similarity desc, m.item_id
          )
          from top_matches m
          where m.quote_uuid = r.quote_uuid
        ), '[]'::jsonb)
      )
      order by r.similarity desc, r.quote_uuid
    ),
    '[]'::jsonb
  )
  into v_quotes
  from ranked_quotes r;

  return jsonb_build_object(
    'model', 'gemini-embedding-2@1536',
    'indexed', coalesce(v_indexed, 0),
    'pending', coalesce(v_pending, 0),
    'quotes', coalesce(v_quotes, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.fds_match_quote_reference_images(float8[], int) from public, anon;
grant execute on function public.fds_match_quote_reference_images(float8[], int) to authenticated, service_role;

create or replace function public.fds_quote_image_search_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_total int;
  v_ready int;
  v_pending int;
  v_failed int;
  v_enabled boolean;
begin
  if not public.bwf_has_role(array['admin', 'uploader', 'pm']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  select
    count(*)::int,
    count(*) filter (where status = 'ready')::int,
    count(*) filter (where status in ('pending', 'processing'))::int,
    count(*) filter (where status = 'failed')::int
  into v_total, v_ready, v_pending, v_failed
  from public.fds_quote_image_index;

  select coalesce(f.enabled, false)
  into v_enabled
  from public.fds_runtime_flags f
  where f.key = 'quote_reference_image_search';

  return jsonb_build_object(
    'enabled', coalesce(v_enabled, false),
    'model', 'gemini-embedding-2@1536',
    'dim', 1536,
    'total', coalesce(v_total, 0),
    'ready', coalesce(v_ready, 0),
    'pending', coalesce(v_pending, 0),
    'failed', coalesce(v_failed, 0),
    'can_manage', public.bwf_has_role(array['admin', 'uploader'])
  );
end;
$$;

revoke all on function public.fds_quote_image_search_status() from public, anon;
grant execute on function public.fds_quote_image_search_status() to authenticated, service_role;

create or replace function public.fds_quote_image_enqueue_missing()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  if not public.bwf_has_role(array['admin', 'uploader']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  with urls as (
    select i.image as url
    from public.bwf_quote_item i
    join public.fds_latest_quote_versions l on l.id = i.quote_uuid
    where i.image like 'http%'
      and not coalesce(i.is_section_title, false)
      and not coalesce(i.is_custom_term, false)
    union
    select i.reference_image
    from public.bwf_quote_item i
    join public.fds_latest_quote_versions l on l.id = i.quote_uuid
    where i.reference_image like 'http%'
      and not coalesce(i.is_section_title, false)
      and not coalesce(i.is_custom_term, false)
  ),
  inserted as (
    insert into public.fds_quote_image_index (url_hash, image_url)
    select encode(sha256(convert_to(u.url, 'UTF8')), 'hex'), u.url
    from urls u
    where u.url is not null
      and u.url <> ''
    on conflict (url_hash) do nothing
    returning 1
  )
  select count(*)::int into v_count from inserted;

  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.fds_quote_image_enqueue_missing() from public, anon;
grant execute on function public.fds_quote_image_enqueue_missing() to authenticated, service_role;

insert into public.fds_runtime_flags (key, enabled)
values ('quote_reference_image_search', false)
on conflict (key) do nothing;

insert into public.fds_quote_image_index (url_hash, image_url)
select encode(sha256(convert_to(u.url, 'UTF8')), 'hex'), u.url
from (
  select i.image as url
  from public.bwf_quote_item i
  join public.fds_latest_quote_versions l on l.id = i.quote_uuid
  where i.image like 'http%'
    and not coalesce(i.is_section_title, false)
    and not coalesce(i.is_custom_term, false)
  union
  select i.reference_image
  from public.bwf_quote_item i
  join public.fds_latest_quote_versions l on l.id = i.quote_uuid
  where i.reference_image like 'http%'
    and not coalesce(i.is_section_title, false)
    and not coalesce(i.is_custom_term, false)
) u
where u.url is not null
  and u.url <> ''
on conflict (url_hash) do nothing;

notify pgrst, 'reload schema';
