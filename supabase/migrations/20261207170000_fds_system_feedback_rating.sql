alter table public.fds_system_feedback
  add column if not exists rating smallint check (rating between 1 and 5);

do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'fds_system_feedback'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%body ~%'
  loop
    execute format('alter table public.fds_system_feedback drop constraint %I', constraint_name);
  end loop;
end $$;

alter table public.fds_system_feedback
  drop constraint if exists fds_system_feedback_content_check;
alter table public.fds_system_feedback
  add constraint fds_system_feedback_content_check
  check (rating is not null or body ~ '[^[:space:]]');

drop function if exists public.fds_submit_system_feedback(uuid, text, smallint, text);
drop function if exists fds_feedback_private.submit(uuid, text, smallint, text);

create function fds_feedback_private.submit(p_request_id uuid, p_body text, p_urgency smallint, p_page_label text, p_rating smallint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  receipt uuid;
  message text := trim(coalesce(p_body, ''));
begin
  if actor is null or not exists (
    select 1 from public.platform_user_profiles p
    where p.active is true
      and (p.auth_user_id = actor or lower(p.email) = lower(coalesce(auth.jwt()->>'email', '')))
  ) then
    raise exception 'feedback_permission_denied' using errcode = '42501';
  end if;
  if p_rating is not null and p_rating not between 1 and 5 then
    raise exception 'feedback_invalid' using errcode = '22023';
  end if;
  if char_length(message) > 4000 or (p_rating is null and message !~ '[^[:space:]]') then
    raise exception 'feedback_invalid' using errcode = '22023';
  end if;
  insert into public.fds_system_feedback (request_id, submitted_by, submitter_email, body, urgency, page_label, rating)
  values (p_request_id, actor, auth.jwt()->>'email', message, p_urgency, nullif(trim(p_page_label), ''), p_rating)
  on conflict (submitted_by, request_id) do nothing returning id into receipt;
  if receipt is null then
    select id into receipt from public.fds_system_feedback
    where submitted_by = actor and request_id = p_request_id and body = message and urgency = p_urgency
      and rating is not distinct from p_rating
      and page_label is not distinct from nullif(trim(p_page_label), '');
    if receipt is null then raise exception 'feedback_request_conflict' using errcode = '23505'; end if;
  end if;
  return receipt;
end;
$$;

create function public.fds_submit_system_feedback(p_request_id uuid, p_body text, p_urgency smallint, p_page_label text, p_rating smallint default null)
returns uuid language sql security invoker set search_path = '' as $$
  select fds_feedback_private.submit(p_request_id, p_body, p_urgency, p_page_label, p_rating);
$$;

revoke all on function fds_feedback_private.submit(uuid, text, smallint, text, smallint),
  public.fds_submit_system_feedback(uuid, text, smallint, text, smallint) from public, anon, authenticated;
grant execute on function fds_feedback_private.submit(uuid, text, smallint, text, smallint),
  public.fds_submit_system_feedback(uuid, text, smallint, text, smallint) to authenticated;
