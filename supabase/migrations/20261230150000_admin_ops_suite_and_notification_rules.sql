-- 管理員系統運維套件：統一通知規則表 + pg_cron 啟用/停用控制 RPC
-- 僅 admin（public.bwf_has_role(array['admin'])）可讀寫規則或操作排程。

create table if not exists public.fds_notification_rules (
  rule_key text primary key,
  name text not null,
  description text not null default '',
  cron_job_name text,
  schedule_label text not null default '',
  is_active boolean not null default true,
  send_email boolean not null default true,
  send_whatsapp boolean not null default false,
  recipients text[] not null default '{}',
  template_preview text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.fds_notification_rules enable row level security;

drop policy if exists fds_notification_rules_admin_select on public.fds_notification_rules;
create policy fds_notification_rules_admin_select
  on public.fds_notification_rules
  for select
  to authenticated
  using (public.bwf_has_role(array['admin']));

drop policy if exists fds_notification_rules_admin_insert on public.fds_notification_rules;
create policy fds_notification_rules_admin_insert
  on public.fds_notification_rules
  for insert
  to authenticated
  with check (public.bwf_has_role(array['admin']));

drop policy if exists fds_notification_rules_admin_update on public.fds_notification_rules;
create policy fds_notification_rules_admin_update
  on public.fds_notification_rules
  for update
  to authenticated
  using (public.bwf_has_role(array['admin']))
  with check (public.bwf_has_role(array['admin']));

insert into public.fds_notification_rules (
  rule_key,
  name,
  description,
  cron_job_name,
  schedule_label,
  is_active,
  send_email,
  send_whatsapp,
  recipients,
  template_preview
)
values
  (
    'wa_delivery_reminder',
    '送貨／安裝 WhatsApp 提醒',
    '於送貨或安裝前透過 WhatsApp Bridge 提醒客戶（自動排除 PP 項目，件數以同一天物流單為準）。',
    'fds-wa-reminders',
    '每 5 分鐘（UTC */5 * * * *）',
    true,
    false,
    true,
    '{}',
    '【送貨及安裝提醒】\n項目單號：{{project_code}}\n送貨日期：{{delivery_day}}\n件數：{{pieces}} 件\n安裝安排：{{install_info}}\n專責項目經理：{{manager_name}}（{{manager_phone}}）'
  ),
  (
    'quote_customer_email',
    '客戶報價電郵與自動跟進',
    '寄出客戶報價連結，並於未查看時每 3 天自動排入跟進郵件（最多自動跟進一次鏈路條件）。',
    'fds-send-quote-email',
    '每 15 分鐘（UTC */15 * * * *）',
    true,
    true,
    false,
    '{}',
    '主旨：報價單 {{quote_id}} — BW Furniture\n內容：附上報價摘要、最多 20 項產品預覽及專屬查看連結 /q/{{short_code}}。'
  ),
  (
    'quote_customer_request',
    '客戶報價選擇／查看通知 PM',
    '客戶提交報價選擇或查看報價單超過 2 小時後，通知該單負責 PM。',
    'fds-notify-customer-request',
    '每分鐘（UTC * * * * *）',
    true,
    true,
    false,
    '{}',
    '主旨：[客戶回覆] 報價單 {{quote_id}} 有新提交／查看紀錄\n內容：列出客戶勾選項目、備註、總金額與直達報價單連結。'
  ),
  (
    'quote_performance_weekly',
    '每週報價表現匯報',
    '每星期二早上統計 BWF 團隊報價與成單表現，經 Resend / Gmail SMTP 寄送週報。',
    'fds-quote-performance-weekly',
    '每週二 09:00 HKT（UTC 0 1 * * 2）',
    true,
    true,
    false,
    array['franco.kaffa@gmail.com', 'angel.kaffa@gmail.com', 'cfb.system@chifung.net'],
    '主旨：[FDS 週報] 報價表現匯報（{{period}}）\n內容：涵蓋各 PM 報價數量、跟進中金額、成單率及本週重點異動。'
  ),
  (
    'document_parse_daily_digest',
    '供應商文件解析每日摘要',
    '每日彙整新上傳、已修改、失敗或卡住中的供應商文件與 Asana 同步狀態。',
    'fds-document-parse-daily-digest',
    '每日 09:15 HKT（UTC 15 1 * * *）',
    true,
    true,
    false,
    array['cfb.system@chifung.net'],
    '主旨：[FDS 日報] 供應商文件解析摘要（{{date_hk}}）\n內容：新增文件數、解析完成/失敗數、提取項目總數與待處理提醒。'
  ),
  (
    'login_weekly_digest',
    '每週登入紀錄摘要',
    '每星期一早上彙整過去 7 日系統登入紀錄、帳號活躍度與異常 IP 警示。',
    'fds-login-weekly-digest',
    '每週一 10:00 HKT（UTC 0 2 * * 1）',
    true,
    true,
    false,
    array['franco.kaffa@gmail.com', 'angel.kaffa@gmail.com', 'cfb.system@chifung.net'],
    '主旨：[FDS 週報] 系統登入紀錄摘要（{{period}}）\n內容：總登入次數、獨立帳號數、登入方式分布及需要留意的異常登入。'
  ),
  (
    'upload_log_report',
    'Shopify 上載產品紀錄電郵',
    '於需要時手動觸發或從紀錄頁重發 Shopify 上載產品彙整報告（目前未掛載 pg_cron）。',
    null,
    '手動觸發／重發',
    true,
    true,
    false,
    array['brandingworks.ebiz@gmail.com'],
    '主旨：[FDS] Shopify 上載產品紀錄報告\n內容：彙整指定日期範圍內的成功／失敗上載產品明細。'
  )
on conflict (rule_key) do nothing;

create or replace function public.get_cron_job_states()
returns table (jobname text, schedule text, active boolean)
language plpgsql
security definer
set search_path = public, cron, pg_catalog
as $$
begin
  if not coalesce(public.bwf_has_role(array['admin']), false) then
    raise exception 'permission denied: admin only';
  end if;

  return query
  select j.jobname::text, j.schedule::text, j.active
  from cron.job j
  order by j.jobname;
end;
$$;

create or replace function public.set_auto_flow_cron_active(
  p_jobnames text[],
  p_active boolean,
  p_task_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, cron, pg_catalog
as $$
declare
  r record;
  v_count integer := 0;
begin
  if not coalesce(public.bwf_has_role(array['admin']), false) then
    raise exception 'permission denied: admin only';
  end if;

  if p_jobnames is not null and array_length(p_jobnames, 1) > 0 then
    for r in select j.jobid from cron.job j where j.jobname = any(p_jobnames) loop
      perform cron.alter_job(job_id => r.jobid, active => p_active);
      v_count := v_count + 1;
    end loop;

    if 'fds-wa-reminders' = any(p_jobnames) then
      update public.fds_wa_control
      set paused = (not p_active)
      where singleton = true;
    end if;
  end if;

  if p_task_id is not null and btrim(p_task_id) <> '' then
    update public.fds_notification_rules
    set is_active = p_active,
        updated_at = now(),
        updated_by = auth.uid()
    where rule_key = p_task_id;
  end if;

  return jsonb_build_object('updated_jobs', v_count, 'active', p_active);
end;
$$;

revoke all on function public.get_cron_job_states() from public, anon;
grant execute on function public.get_cron_job_states() to authenticated, service_role;

revoke all on function public.set_auto_flow_cron_active(text[], boolean, text) from public, anon;
grant execute on function public.set_auto_flow_cron_active(text[], boolean, text) to authenticated, service_role;
