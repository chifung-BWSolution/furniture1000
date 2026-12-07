create schema fds_feedback_private;
revoke all on schema fds_feedback_private from public, anon, authenticated;
grant usage on schema fds_feedback_private to authenticated;

create table public.fds_system_feedback (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  submitted_by uuid not null,
  submitter_email text,
  body text not null check (char_length(body) <= 4000),
  urgency smallint not null check (urgency between 1 and 3),
  page_label text check (char_length(page_label) <= 160),
  status text not null default 'new' check (status in ('new', 'in_progress', 'resolved', 'closed')),
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  unique (submitted_by, request_id),
  check (body ~ '[^[:space:]]')
);

create index fds_system_feedback_order_idx on public.fds_system_feedback (urgency desc, created_at desc, id);

create table public.fds_system_feedback_history (
  feedback_id uuid not null references public.fds_system_feedback(id),
  revision integer not null,
  actor_id uuid not null,
  actor_email text,
  previous_status text not null,
  status text not null,
  created_at timestamptz not null default now(),
  primary key (feedback_id, revision)
);

alter table public.fds_system_feedback enable row level security;
alter table public.fds_system_feedback_history enable row level security;
revoke all on public.fds_system_feedback, public.fds_system_feedback_history from public, anon, authenticated;
grant select on public.fds_system_feedback, public.fds_system_feedback_history to authenticated;
grant update (status) on public.fds_system_feedback to authenticated;

create policy fds_system_feedback_read on public.fds_system_feedback for select to authenticated
using ((select public.bwf_has_role(array['admin'])));
create policy fds_system_feedback_manage on public.fds_system_feedback for update to authenticated
using ((select public.bwf_has_role(array['admin'])))
with check ((select public.bwf_has_role(array['admin'])));
create policy fds_system_feedback_history_read on public.fds_system_feedback_history for select to authenticated
using ((select public.bwf_has_role(array['admin'])));

create function fds_feedback_private.submit(p_request_id uuid, p_body text, p_urgency smallint, p_page_label text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  receipt uuid;
begin
  if actor is null or not exists (
    select 1 from public.platform_user_profiles p
    where p.active is true
      and (p.auth_user_id = actor or lower(p.email) = lower(coalesce(auth.jwt()->>'email', '')))
  ) then
    raise exception 'feedback_permission_denied' using errcode = '42501';
  end if;
  insert into public.fds_system_feedback (request_id, submitted_by, submitter_email, body, urgency, page_label)
  values (p_request_id, actor, auth.jwt()->>'email', trim(p_body), p_urgency, nullif(trim(p_page_label), ''))
  on conflict (submitted_by, request_id) do nothing returning id into receipt;
  if receipt is null then
    select id into receipt from public.fds_system_feedback
    where submitted_by = actor and request_id = p_request_id and body = trim(p_body) and urgency = p_urgency
      and page_label is not distinct from nullif(trim(p_page_label), '');
    if receipt is null then raise exception 'feedback_request_conflict' using errcode = '23505'; end if;
  end if;
  return receipt;
end;
$$;

create function public.fds_submit_system_feedback(p_request_id uuid, p_body text, p_urgency smallint, p_page_label text)
returns uuid language sql security invoker set search_path = '' as $$
  select fds_feedback_private.submit(p_request_id, p_body, p_urgency, p_page_label);
$$;

revoke all on function fds_feedback_private.submit(uuid, text, smallint, text),
  public.fds_submit_system_feedback(uuid, text, smallint, text) from public, anon, authenticated;
grant execute on function fds_feedback_private.submit(uuid, text, smallint, text),
  public.fds_submit_system_feedback(uuid, text, smallint, text) to authenticated;

create function fds_feedback_private.record_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    new.revision := old.revision + 1;
    insert into public.fds_system_feedback_history (feedback_id, revision, actor_id, actor_email, previous_status, status)
    values (old.id, new.revision, auth.uid(), auth.jwt()->>'email', old.status, new.status);
  end if;
  return new;
end;
$$;
revoke all on function fds_feedback_private.record_status() from public, anon, authenticated;
create trigger fds_system_feedback_status_history
before update of status on public.fds_system_feedback
for each row execute function fds_feedback_private.record_status();
