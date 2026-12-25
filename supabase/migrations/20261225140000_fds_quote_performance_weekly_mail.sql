-- FDS 報價表現每週二電郵匯報：發送冪等紀錄表與 pg_cron 排程。
-- 排程時間：0 1 * * 2 (UTC) = 每星期二 09:00 Asia/Hong_Kong。
-- Host 由本庫既有的 fds-process-jobs / fds-pms-category-demand 自動判斷，
-- 避免 preview branch 打到正式庫。

create table if not exists public.fds_quote_performance_email_runs (
  id uuid primary key default gen_random_uuid(),
  report_date date not null,
  recipient text not null,
  status text not null check (status in ('pending', 'sent', 'failed')),
  provider text,
  provider_id text,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (report_date, recipient)
);

create index if not exists fds_quote_performance_email_runs_date_idx
  on public.fds_quote_performance_email_runs (report_date desc);

alter table public.fds_quote_performance_email_runs enable row level security;
revoke all on table public.fds_quote_performance_email_runs from public, anon, authenticated;
grant select on table public.fds_quote_performance_email_runs to authenticated;

drop policy if exists "fds_quote_performance_email_runs_select_admin" on public.fds_quote_performance_email_runs;
create policy "fds_quote_performance_email_runs_select_admin"
  on public.fds_quote_performance_email_runs
  for select
  to authenticated
  using (public.bwf_has_role(array['admin']));

do $cron$
declare
  v_host text;
  v_command text;
begin
  select substring(command from $re$https://[a-z0-9]+\.supabase\.co$re$)
    into v_host
  from cron.job
  where jobname = 'fds-process-jobs'
  limit 1;

  if v_host is null or v_host = '' then
    select substring(command from $re$https://[a-z0-9]+\.supabase\.co$re$)
      into v_host
    from cron.job
    where jobname = 'fds-pms-category-demand'
    limit 1;
  end if;

  if v_host is null or v_host = '' then
    v_host := 'https://riaubhtruisbwdlwjzur.supabase.co';
  end if;

  perform cron.unschedule('fds-quote-performance-weekly')
  from cron.job
  where jobname = 'fds-quote-performance-weekly';

  v_command := format($job$
    select net.http_post(
      url := %L || '/functions/v1/fds-quote-performance',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-worker-secret', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'fds_worker_secret'
          limit 1
        )
      ),
      body := '{"action":"send_weekly","source":"cron"}'::jsonb,
      timeout_milliseconds := 30000
    ) as request_id;
  $job$, v_host);

  perform cron.schedule('fds-quote-performance-weekly', '0 1 * * 2', v_command);
end
$cron$;

notify pgrst, 'reload schema';
