-- 補齊 API + MCP 連接頁先前未接入日誌的 7 條連線。
-- 統計格式對齊 PMS public.api_mcp_call_logs；既有 15 條仍讀原本業務表。
-- Gamma 與 Canva 共用 canva_design_sessions，Canva 統計排除 Gamma 以免重複計數。
-- PMS 帳號同步由 PMS 專案的 sync-pms-auth-to-bwf 處理，日誌寫入本表，不在 PMS 重複計 FDS 連線。

CREATE TABLE IF NOT EXISTS public.api_mcp_call_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id text NOT NULL,
  actor text NOT NULL,
  action text NOT NULL,
  status text NOT NULL DEFAULT '成功' CHECK (status IN ('成功', '失敗')),
  meta jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_api_mcp_call_logs_conn_time
  ON public.api_mcp_call_logs (connection_id, created_at DESC);

ALTER TABLE public.api_mcp_call_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.api_mcp_call_logs FROM PUBLIC, anon, authenticated;
GRANT INSERT, SELECT ON public.api_mcp_call_logs TO service_role;

-- 歷史 OAuth 連線回填一次，之後只靠實際呼叫寫入。
INSERT INTO public.api_mcp_call_logs (connection_id, actor, action, status, meta, created_at)
SELECT 'oauth-callbacks', COALESCE(asana_user_name, 'Asana'), 'Asana OAuth 授權', '成功',
       jsonb_build_object('provider', 'asana', 'backfill', true),
       COALESCE(connected_at, updated_at, now())
FROM public.fds_asana_oauth_tokens
WHERE NOT EXISTS (
  SELECT 1 FROM public.api_mcp_call_logs
  WHERE connection_id = 'oauth-callbacks' AND meta->>'backfill' = 'true' AND meta->>'provider' = 'asana'
);

INSERT INTO public.api_mcp_call_logs (connection_id, actor, action, status, meta, created_at)
SELECT 'oauth-callbacks', COALESCE(account_name, 'Canva'), 'Canva OAuth 授權', '成功',
       jsonb_build_object('provider', 'canva', 'backfill', true),
       COALESCE(connected_at, updated_at, now())
FROM public.canva_connections
WHERE NOT EXISTS (
  SELECT 1 FROM public.api_mcp_call_logs
  WHERE connection_id = 'oauth-callbacks' AND meta->>'backfill' = 'true' AND meta->>'provider' = 'canva'
);

INSERT INTO public.api_mcp_call_logs (connection_id, actor, action, status, meta, created_at)
SELECT 'oauth-callbacks', COALESCE(shop_domain, 'Shopify'), 'Shopify OAuth 授權', '成功',
       jsonb_build_object('provider', 'shopify', 'backfill', true),
       COALESCE(connected_at, updated_at, now())
FROM public.shopify_connections
WHERE NOT EXISTS (
  SELECT 1 FROM public.api_mcp_call_logs
  WHERE connection_id = 'oauth-callbacks' AND meta->>'backfill' = 'true' AND meta->>'provider' = 'shopify'
);

INSERT INTO public.api_mcp_call_logs (connection_id, actor, action, status, meta, created_at)
SELECT 'gamma-api', COALESCE(LEFT(staff_id::text, 8), 'PM'),
       LEFT('Gamma 簡報生成' || COALESCE(' · ' || error, ''), 160),
       CASE WHEN LOWER(COALESCE(status, '')) IN ('failed', 'error') THEN '失敗' ELSE '成功' END,
       jsonb_build_object('provider', 'gamma', 'backfill', true, 'session_id', id),
       created_at
FROM public.canva_design_sessions
WHERE (COALESCE(populate_report->>'provider','') = 'gamma' OR COALESCE(canva_design_id,'') LIKE 'gamma:%')
  AND NOT EXISTS (
    SELECT 1 FROM public.api_mcp_call_logs
    WHERE connection_id = 'gamma-api' AND meta->>'backfill' = 'true'
  );

CREATE OR REPLACE FUNCTION public.get_api_mcp_connection_stats()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  cutoff timestamptz := now() - interval '30 days';
  res jsonb := '{}'::jsonb;
  v_conn text;
  v_calls int;
  v_last timestamptz;
  v_logs jsonb;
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

  -- 5. canva-ai <- canva_design_sessions（排除 Gamma，避免同 Gamma 重複計數）
  res := res || jsonb_build_object('canva-ai', jsonb_build_object(
    'calls_30d', (SELECT COUNT(*)::int FROM public.canva_design_sessions WHERE created_at >= cutoff AND COALESCE(populate_report->>'provider','') <> 'gamma' AND COALESCE(canva_design_id,'') NOT LIKE 'gamma:%'),
    'last_called_at', (SELECT MAX(created_at) FROM public.canva_design_sessions WHERE COALESCE(populate_report->>'provider','') <> 'gamma' AND COALESCE(canva_design_id,'') NOT LIKE 'gamma:%'),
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
        WHERE COALESCE(populate_report->>'provider','') <> 'gamma'
          AND COALESCE(canva_design_id,'') NOT LIKE 'gamma:%'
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


  -- 16-22. 先前未接入的連線：統一讀 api_mcp_call_logs（對齊 PMS）
  FOREACH v_conn IN ARRAY ARRAY[
    'google-translation',
    'gamma-api',
    'pms-sync-inbound',
    'oauth-callbacks',
    'supabase-mcp-prod',
    'supabase-mcp-branch',
    'supabase-mcp-pms'
  ]
  LOOP
    SELECT
      COUNT(*) FILTER (WHERE created_at >= cutoff)::int,
      MAX(created_at),
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'time', r.created_at,
          'actor', r.actor,
          'action', r.action,
          'status', r.status
        ) ORDER BY r.created_at DESC)
        FROM (
          SELECT created_at, actor, action, status
          FROM public.api_mcp_call_logs
          WHERE connection_id = v_conn
          ORDER BY created_at DESC
          LIMIT 5
        ) r
      ), '[]'::jsonb)
    INTO v_calls, v_last, v_logs
    FROM public.api_mcp_call_logs
    WHERE connection_id = v_conn;

    res := res || jsonb_build_object(
      v_conn, jsonb_build_object(
        'calls_30d', COALESCE(v_calls, 0),
        'last_called_at', v_last,
        'source_table', 'api_mcp_call_logs',
        'logs', COALESCE(v_logs, '[]'::jsonb)
      )
    );
  END LOOP;

  RETURN res;
END;
$$;


REVOKE ALL ON FUNCTION public.get_api_mcp_connection_stats() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_api_mcp_connection_stats() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
