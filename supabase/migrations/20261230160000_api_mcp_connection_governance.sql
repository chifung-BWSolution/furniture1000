-- API + MCP 連接治理表 + 即時統計 RPC（100% 真實資料庫統計）
-- Project: riaubhtruisbwdlwjzur

CREATE TABLE IF NOT EXISTS public.api_mcp_connection_settings (
  connection_id text PRIMARY KEY,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  auth_expiry date,
  notes text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.api_mcp_connection_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "api_mcp_connection_settings_select_admin" ON public.api_mcp_connection_settings;
CREATE POLICY "api_mcp_connection_settings_select_admin"
  ON public.api_mcp_connection_settings
  FOR SELECT
  TO authenticated
  USING (public.bwf_has_role(array['admin']));

DROP POLICY IF EXISTS "api_mcp_connection_settings_insert_admin" ON public.api_mcp_connection_settings;
CREATE POLICY "api_mcp_connection_settings_insert_admin"
  ON public.api_mcp_connection_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (public.bwf_has_role(array['admin']));

DROP POLICY IF EXISTS "api_mcp_connection_settings_update_admin" ON public.api_mcp_connection_settings;
CREATE POLICY "api_mcp_connection_settings_update_admin"
  ON public.api_mcp_connection_settings
  FOR UPDATE
  TO authenticated
  USING (public.bwf_has_role(array['admin']))
  WITH CHECK (public.bwf_has_role(array['admin']));

CREATE OR REPLACE FUNCTION public.get_api_mcp_connection_stats()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  cutoff timestamptz := now() - interval '30 days';
  res jsonb := '{}'::jsonb;
BEGIN
  IF NOT (
    current_user IN ('postgres', 'service_role')
    OR COALESCE(auth.role(), '') = 'service_role'
    OR COALESCE(public.bwf_has_role(array['admin']), false)
  ) THEN
    RAISE EXCEPTION 'permission denied: admin only';
  END IF;

  -- 1. google-gemini <- ai_usage_logs（排除 xAI Grok fallback）
  res := res || jsonb_build_object('google-gemini', jsonb_build_object(
    'calls_30d', (
      SELECT COUNT(*)::int
      FROM public.ai_usage_logs
      WHERE created_at >= cutoff
        AND COALESCE(meta->>'fallback', '') <> 'xai'
        AND LOWER(COALESCE(model, '')) NOT LIKE '%grok%'
    ),
    'last_called_at', (
      SELECT MAX(created_at)
      FROM public.ai_usage_logs
      WHERE COALESCE(meta->>'fallback', '') <> 'xai'
        AND LOWER(COALESCE(model, '')) NOT LIKE '%grok%'
    ),
    'source_table', 'ai_usage_logs',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', created_at,
          'actor', COALESCE(NULLIF(user_email, ''), source, '系統'),
          'action', LEFT(COALESCE(feature, 'AI 呼叫') || COALESCE(' · ' || model, ''), 64),
          'status', '成功'
        ) AS row_obj
        FROM public.ai_usage_logs
        WHERE COALESCE(meta->>'fallback', '') <> 'xai'
          AND LOWER(COALESCE(model, '')) NOT LIKE '%grok%'
        ORDER BY created_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 2. xai-grok <- ai_usage_logs（fallback=xai 或 model 含 grok）
  res := res || jsonb_build_object('xai-grok', jsonb_build_object(
    'calls_30d', (
      SELECT COUNT(*)::int
      FROM public.ai_usage_logs
      WHERE created_at >= cutoff
        AND (meta->>'fallback' = 'xai' OR LOWER(COALESCE(model, '')) LIKE '%grok%')
    ),
    'last_called_at', (
      SELECT MAX(created_at)
      FROM public.ai_usage_logs
      WHERE meta->>'fallback' = 'xai' OR LOWER(COALESCE(model, '')) LIKE '%grok%'
    ),
    'source_table', 'ai_usage_logs',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', created_at,
          'actor', COALESCE(NULLIF(user_email, ''), source, '系統'),
          'action', LEFT(COALESCE(feature, 'OCR / 備援呼叫') || COALESCE(' · ' || model, ''), 64),
          'status', '成功'
        ) AS row_obj
        FROM public.ai_usage_logs
        WHERE meta->>'fallback' = 'xai' OR LOWER(COALESCE(model, '')) LIKE '%grok%'
        ORDER BY created_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 3. resend-smtp <- email_notification_logs（排除 whatsapp provider）
  res := res || jsonb_build_object('resend-smtp', jsonb_build_object(
    'calls_30d', (
      SELECT COUNT(*)::int
      FROM public.email_notification_logs
      WHERE sent_at >= cutoff
        AND COALESCE(provider, '') <> 'whatsapp'
    ),
    'last_called_at', (
      SELECT MAX(sent_at)
      FROM public.email_notification_logs
      WHERE COALESCE(provider, '') <> 'whatsapp'
    ),
    'source_table', 'email_notification_logs',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', sent_at,
          'actor', COALESCE(NULLIF(recipient, ''), '收件人'),
          'action', LEFT(COALESCE(notification_type, '電郵通知') || COALESCE(' · ' || related_quote_id, ''), 64),
          'status', CASE WHEN LOWER(COALESCE(status, '')) = 'failed' THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.email_notification_logs
        WHERE COALESCE(provider, '') <> 'whatsapp'
        ORDER BY sent_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 4. whatsapp-bridge <- fds_wa_reminders
  res := res || jsonb_build_object('whatsapp-bridge', jsonb_build_object(
    'calls_30d', (
      SELECT COUNT(*)::int
      FROM public.fds_wa_reminders
      WHERE COALESCE(sent_at, started_at, planned_at) >= cutoff
    ),
    'last_called_at', (
      SELECT MAX(COALESCE(sent_at, started_at, planned_at))
      FROM public.fds_wa_reminders
    ),
    'source_table', 'fds_wa_reminders',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', COALESCE(sent_at, started_at, planned_at),
          'actor', COALESCE(NULLIF(masked_phone, ''), '客戶'),
          'action', LEFT(COALESCE(kind, '提醒') || COALESCE(' · ' || reason, ''), 64),
          'status', CASE WHEN LOWER(COALESCE(status, '')) IN ('failed', 'blocked', 'offline', 'unknown') THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.fds_wa_reminders
        ORDER BY COALESCE(sent_at, started_at, planned_at) DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 5. canva-ai <- canva_design_sessions
  res := res || jsonb_build_object('canva-ai', jsonb_build_object(
    'calls_30d', (SELECT COUNT(*)::int FROM public.canva_design_sessions WHERE created_at >= cutoff),
    'last_called_at', (SELECT MAX(created_at) FROM public.canva_design_sessions),
    'source_table', 'canva_design_sessions',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', created_at,
          'actor', COALESCE(LEFT(staff_id::text, 8), 'PM'),
          'action', LEFT('簡報生成（' || COALESCE(generation_mode, 'ai') || '）' || COALESCE(' · ' || error, ''), 64),
          'status', CASE WHEN LOWER(COALESCE(status, '')) IN ('failed', 'error') THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.canva_design_sessions
        ORDER BY created_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 6. asana-api <- fds_asana_attachment_sync
  res := res || jsonb_build_object('asana-api', jsonb_build_object(
    'calls_30d', (
      SELECT COUNT(*)::int
      FROM public.fds_asana_attachment_sync
      WHERE COALESCE(synced_at, updated_at, created_at) >= cutoff
    ),
    'last_called_at', (
      SELECT MAX(COALESCE(synced_at, updated_at, created_at))
      FROM public.fds_asana_attachment_sync
    ),
    'source_table', 'fds_asana_attachment_sync',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', COALESCE(synced_at, updated_at, created_at),
          'actor', 'Asana 同步',
          'action', LEFT(COALESCE(file_name, asana_attachment_gid, '附件同步'), 64),
          'status', CASE WHEN LOWER(COALESCE(status, '')) IN ('failed', 'error') THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.fds_asana_attachment_sync
        ORDER BY COALESCE(synced_at, updated_at, created_at) DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 7. shopify-admin <- upload_log
  res := res || jsonb_build_object('shopify-admin', jsonb_build_object(
    'calls_30d', (SELECT COUNT(*)::int FROM public.upload_log WHERE logged_at >= cutoff),
    'last_called_at', (SELECT MAX(logged_at) FROM public.upload_log),
    'source_table', 'upload_log',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', logged_at,
          'actor', COALESCE(NULLIF(user_name, ''), NULLIF(user_email, ''), '系統'),
          'action', LEFT(COALESCE(action, '上架') || COALESCE(' · ' || product_sku, ''), 64),
          'status', '成功'
        ) AS row_obj
        FROM public.upload_log
        ORDER BY logged_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 8. pms-supabase <- fds_pms_category_demand
  res := res || jsonb_build_object('pms-supabase', jsonb_build_object(
    'calls_30d', (SELECT COUNT(*)::int FROM public.fds_pms_category_demand WHERE updated_at >= cutoff),
    'last_called_at', (SELECT MAX(updated_at) FROM public.fds_pms_category_demand),
    'source_table', 'fds_pms_category_demand',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', updated_at,
          'actor', 'PMS 類別聚合排程',
          'action', LEFT(COALESCE(pms_type, '類別') || '（需求量 ' || COALESCE(demand_qty, 0)::text || '）', 64),
          'status', '成功'
        ) AS row_obj
        FROM public.fds_pms_category_demand
        ORDER BY updated_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 9. supabase-management <- shopify_connections
  res := res || jsonb_build_object('supabase-management', jsonb_build_object(
    'calls_30d', (SELECT COUNT(*)::int FROM public.shopify_connections WHERE updated_at >= cutoff),
    'last_called_at', (SELECT MAX(updated_at) FROM public.shopify_connections),
    'source_table', 'shopify_connections',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', updated_at,
          'actor', COALESCE(shop_domain, 'Shopify 連線'),
          'action', LEFT('Token 狀態更新' || COALESCE(' · ' || last_refresh_error, ''), 64),
          'status', CASE WHEN COALESCE(last_refresh_error, '') <> '' THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.shopify_connections
        ORDER BY updated_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 10. vercel-pdf-split <- processing_jobs (job_type ilike '%split%')
  res := res || jsonb_build_object('vercel-pdf-split', jsonb_build_object(
    'calls_30d', (
      SELECT COUNT(*)::int
      FROM public.processing_jobs
      WHERE created_at >= cutoff AND job_type ILIKE '%split%'
    ),
    'last_called_at', (
      SELECT MAX(created_at)
      FROM public.processing_jobs
      WHERE job_type ILIKE '%split%'
    ),
    'source_table', 'processing_jobs',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', COALESCE(finished_at, started_at, created_at),
          'actor', COALESCE(worker, 'vercel-pdf-split'),
          'action', LEFT(COALESCE(job_type, 'pdf_split') || COALESCE(' · ' || error, ''), 64),
          'status', CASE WHEN LOWER(COALESCE(status, '')) = 'failed' THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.processing_jobs
        WHERE job_type ILIKE '%split%'
        ORDER BY created_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 11. tripo-3d <- processing_jobs (job_type = 'generate_tripo')
  res := res || jsonb_build_object('tripo-3d', jsonb_build_object(
    'calls_30d', (
      SELECT COUNT(*)::int
      FROM public.processing_jobs
      WHERE created_at >= cutoff AND job_type = 'generate_tripo'
    ),
    'last_called_at', (
      SELECT MAX(created_at)
      FROM public.processing_jobs
      WHERE job_type = 'generate_tripo'
    ),
    'source_table', 'processing_jobs',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', COALESCE(finished_at, started_at, created_at),
          'actor', COALESCE(worker, 'tripo'),
          'action', LEFT(COALESCE(job_type, 'generate_tripo') || COALESCE(' · ' || error, ''), 64),
          'status', CASE WHEN LOWER(COALESCE(status, '')) = 'failed' THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.processing_jobs
        WHERE job_type = 'generate_tripo'
        ORDER BY created_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 12. pms-sso <- login_log
  res := res || jsonb_build_object('pms-sso', jsonb_build_object(
    'calls_30d', (
      SELECT COUNT(*)::int
      FROM public.login_log
      WHERE logged_at >= cutoff
        AND (LOWER(COALESCE(login_method, '')) LIKE '%pms%' OR LOWER(COALESCE(login_method, '')) LIKE '%sso%')
    ),
    'last_called_at', (
      SELECT MAX(logged_at)
      FROM public.login_log
      WHERE LOWER(COALESCE(login_method, '')) LIKE '%pms%' OR LOWER(COALESCE(login_method, '')) LIKE '%sso%'
    ),
    'source_table', 'login_log',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', logged_at,
          'actor', COALESCE(NULLIF(user_name, ''), NULLIF(user_email, ''), '登入用戶'),
          'action', LEFT(COALESCE(event, '登入') || ' · ' || COALESCE(login_method, 'pms_sso'), 64),
          'status', '成功'
        ) AS row_obj
        FROM public.login_log
        WHERE LOWER(COALESCE(login_method, '')) LIKE '%pms%' OR LOWER(COALESCE(login_method, '')) LIKE '%sso%'
        ORDER BY logged_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 13. skp-worker-agent <- fds_skp_device_audit
  res := res || jsonb_build_object('skp-worker-agent', jsonb_build_object(
    'calls_30d', (SELECT COUNT(*)::int FROM public.fds_skp_device_audit WHERE at >= cutoff),
    'last_called_at', (SELECT MAX(at) FROM public.fds_skp_device_audit),
    'source_table', 'fds_skp_device_audit',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', at,
          'actor', COALESCE(LEFT(device_id::text, 8), LEFT(actor_user_id::text, 8), 'SKP Worker'),
          'action', LEFT(COALESCE(action, 'worker_event'), 64),
          'status', CASE WHEN LOWER(COALESCE(result, '')) IN ('error', 'failed', 'denied') THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.fds_skp_device_audit
        ORDER BY at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 14. dev-command-logs <- bwf_development_command_logs
  res := res || jsonb_build_object('dev-command-logs', jsonb_build_object(
    'calls_30d', (SELECT COUNT(*)::int FROM public.bwf_development_command_logs WHERE created_at >= cutoff),
    'last_called_at', (SELECT MAX(created_at) FROM public.bwf_development_command_logs),
    'source_table', 'bwf_development_command_logs',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', created_at,
          'actor', COALESCE(NULLIF(developer_name, ''), NULLIF(developer_email, ''), '開發者'),
          'action', LEFT(COALESCE(instruction_text, task_reference, '指令紀錄'), 64),
          'status', CASE WHEN LOWER(COALESCE(status, '')) IN ('failed', 'error') THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.bwf_development_command_logs
        ORDER BY created_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  -- 15. pg-cron-workers <- processing_jobs
  res := res || jsonb_build_object('pg-cron-workers', jsonb_build_object(
    'calls_30d', (SELECT COUNT(*)::int FROM public.processing_jobs WHERE created_at >= cutoff),
    'last_called_at', (SELECT MAX(created_at) FROM public.processing_jobs),
    'source_table', 'processing_jobs',
    'logs', COALESCE((
      SELECT jsonb_agg(row_obj)
      FROM (
        SELECT jsonb_build_object(
          'time', COALESCE(finished_at, started_at, created_at),
          'actor', COALESCE(worker, 'pg_cron'),
          'action', LEFT(COALESCE(job_type, 'job') || COALESCE(' · ' || error, ''), 64),
          'status', CASE WHEN LOWER(COALESCE(status, '')) = 'failed' THEN '失敗' ELSE '成功' END
        ) AS row_obj
        FROM public.processing_jobs
        ORDER BY created_at DESC NULLS LAST
        LIMIT 5
      ) t
    ), '[]'::jsonb)
  ));

  RETURN res;
END;
$$;

REVOKE ALL ON FUNCTION public.get_api_mcp_connection_stats() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_api_mcp_connection_stats() TO authenticated, service_role;
