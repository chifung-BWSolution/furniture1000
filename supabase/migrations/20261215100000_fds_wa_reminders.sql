-- One confirmed recipient per delivery batch. Only trusted backend staff may enrol.
create table public.fds_wa_deliveries (
  delivery_id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  customer_id uuid not null,
  phone_field text not null check (phone_field in ('phone_display','phone_number_a','phone_number_b')),
  country_code text not null check (country_code ~ '^[1-9][0-9]{0,2}$'),
  phone_hash text not null check (phone_hash ~ '^[0-9a-f]{64}$'),
  confirmed boolean not null default false,
  opted_in boolean not null default false,
  delivery_day date not null,
  delivery_from time, delivery_to time,
  installer_day date, installer_from time, installer_to time,
  check ((delivery_from is null) = (delivery_to is null) and delivery_from < delivery_to),
  check ((installer_from is null) = (installer_to is null) and installer_from < installer_to),
  check (installer_from is null or installer_day is not null),
  check (installer_day >= delivery_day),
  version bigint not null default 1,
  revision uuid not null default gen_random_uuid(),
  unique (order_id,delivery_day,customer_id,delivery_from)
);
create unique index fds_wa_no_slot on public.fds_wa_deliveries(order_id,delivery_day,customer_id)
  where delivery_from is null;

create table public.fds_wa_reminders (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.fds_wa_deliveries,
  version bigint not null, customer_id uuid not null,
  kind text not null default 'delivery_eve' check (kind='delivery_eve'),
  planned_at timestamptz not null,
  masked_phone text, status text not null default 'pending'
    check (status in ('pending','sending','sent','offline','blocked','unknown','closed')),
  attempts integer not null default 0,
  started_at timestamptz, sent_at timestamptz, http_status integer, message_id text,
  reason text,
  unique(delivery_id,version,kind,customer_id)
);
create index fds_wa_due on public.fds_wa_reminders(planned_at) where status in ('pending','offline');
create table public.fds_wa_control (
  singleton boolean primary key default true check(singleton),
  paused boolean not null default false,
  alert_http integer, alert_at timestamptz
);
insert into public.fds_wa_control default values;
alter table public.fds_wa_deliveries enable row level security;
alter table public.fds_wa_reminders enable row level security;
alter table public.fds_wa_control enable row level security;
revoke all on public.fds_wa_deliveries, public.fds_wa_reminders, public.fds_wa_control from public,anon,authenticated;
grant select,insert,update on public.fds_wa_deliveries, public.fds_wa_reminders, public.fds_wa_control to service_role;

create function public.fds_wa_schedule() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_when='BEFORE' then
    new.revision := gen_random_uuid();
    if tg_op='UPDATE' then
      if (new.delivery_id,new.order_id,new.customer_id) is distinct from (old.delivery_id,old.order_id,old.customer_id)
        then raise exception 'Immutable delivery identity'; end if;
      new.version := old.version;
      if (new.delivery_day,new.delivery_from,new.delivery_to) is distinct from
         (old.delivery_day,old.delivery_from,old.delivery_to) then
        new.version := old.version+1;
      end if;
    else
      new.version := 1;
    end if;
    return new;
  end if;
  update public.fds_wa_reminders set status='closed', reason='schedule_changed'
    where delivery_id=new.delivery_id and status in ('pending','offline')
      and (version<>new.version or not new.confirmed or not new.opted_in);
  if new.confirmed and new.opted_in then
    insert into public.fds_wa_reminders(delivery_id,version,customer_id,planned_at)
      values(new.delivery_id,new.version,new.customer_id,
        ((new.delivery_day-1)+time '10:00') at time zone 'Asia/Hong_Kong')
      on conflict do nothing;
  end if;
  return new;
end $$;
create trigger wa_revision before insert or update on public.fds_wa_deliveries
  for each row execute function public.fds_wa_schedule();
create trigger wa_schedule after insert or update on public.fds_wa_deliveries
  for each row execute function public.fds_wa_schedule();

create function public.fds_wa_claim(p_id uuid,p_revision uuid,p_mask text)
returns boolean language plpgsql set search_path='' as $$
begin
  perform 1 from public.fds_wa_control where not paused for update;
  if not found then return false; end if;
  perform 1 from public.fds_wa_deliveries d join public.fds_wa_reminders r using(delivery_id,version,customer_id)
    where r.id=p_id and d.revision=p_revision and d.confirmed and d.opted_in for update of d;
  if not found then return false; end if;
  update public.fds_wa_reminders set status='sending',started_at=now(),attempts=attempts+1,masked_phone=p_mask,
    reason=null,http_status=null
    where id=p_id and planned_at<=now() and now()<planned_at+interval '8 hours'
      and (status='pending' or (status='offline' and attempts<3 and started_at<=now()-interval '15 minutes'));
  return found;
end $$;
revoke all on function public.fds_wa_claim(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.fds_wa_claim(uuid,uuid,text) to service_role;

create function public.fds_wa_pause() returns trigger language plpgsql set search_path='' as $$
begin
  update public.fds_wa_control set paused=true,alert_http=new.http_status,alert_at=now();
  return new;
end $$;
create trigger wa_pause after update of http_status on public.fds_wa_reminders
  for each row when (new.http_status in (401,403,404)) execute function public.fds_wa_pause();

-- Cron uses this database's own worker host. Never default a preview to production.
do $cron$
declare host text;
begin
  select substring(command from 'https://[a-z0-9]+\.supabase\.co') into host
    from cron.job where jobname in ('fds-process-jobs','fds-catalog-thumbs','fds-quote-image-index')
    and command like '%https://%.supabase.co%' limit 1;
  if host is null then raise exception 'FDS worker host missing'; end if;
  perform cron.schedule('fds-wa-reminders','*/5 * * * *',format($job$
    update public.fds_wa_reminders set status='unknown',reason='interrupted'
      where status='sending' and started_at<now()-interval '5 minutes';
    update public.fds_wa_reminders set status='closed',reason='expired'
      where status in ('pending','offline') and planned_at+interval '8 hours'<=now();
    select net.http_post(url:=%L||'/functions/v1/fds-wa-reminders',
      headers:=jsonb_build_object('Content-Type','application/json','x-worker-secret',
        (select decrypted_secret from vault.decrypted_secrets where name='fds_worker_secret' limit 1)),
      body:='{}'::jsonb,timeout_milliseconds:=90000)
    where exists(select from public.fds_wa_control where not paused)
      and exists(select from public.fds_wa_reminders where status in ('pending','offline') and planned_at<=now());
  $job$,host));
end $cron$;
notify pgrst,'reload schema';
