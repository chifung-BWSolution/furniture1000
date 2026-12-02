-- 參考 FCCD (20261201120000_staff_multi_ip_sessions.sql)：
-- 1. 一般帳號同時允許最多 3 個不同公網 IP 登入（同 IP 多裝置共用 1 個名額）；
--    第 4 個 IP 登入時替換最久未活動 IP 的所有 session。
-- 2. fds_login_email_graylist：灰名單電郵不限同時登入 IP 數（比對已驗證 Auth email）。
-- 3. fds_login_trusted_networks：受信任 IP 段（CIDR），請求來自這些網段時豁免 14 日（336 小時）強制過期。

CREATE TABLE IF NOT EXISTS public.fds_login_email_graylist (
  email text PRIMARY KEY CHECK (email = lower(btrim(email)) AND email <> '')
);

CREATE TABLE IF NOT EXISTS public.fds_login_trusted_networks (
  network cidr PRIMARY KEY
);

ALTER TABLE public.fds_login_email_graylist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fds_login_trusted_networks ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.fds_login_email_graylist, public.fds_login_trusted_networks
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.fds_login_email_graylist, public.fds_login_trusted_networks
  TO service_role;

COMMENT ON TABLE public.fds_login_email_graylist IS
  '不限同時登入公網 IP 數量的帳號電郵（小寫、比對 auth.users.email）。';
COMMENT ON TABLE public.fds_login_trusted_networks IS
  '受信任公網 IP 段（CIDR，單一 IPv4 用 /32、IPv6 用 /128），請求位於這些網段時豁免 14 日 session 過期。';

-- 保留現有有效綁定，將主鍵由 (user_id) 改為 (user_id, auth_session_id)，並記下已被舊規則頂替的歷史 Auth session。
DELETE FROM public.fds_active_sessions WHERE auth_session_id IS NULL;

DO $$
DECLARE
  v_pk_cols text[];
BEGIN
  SELECT array_agg(a.attname ORDER BY u.ord)
    INTO v_pk_cols
  FROM pg_constraint c
  JOIN unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord) ON true
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
  WHERE c.conrelid = 'public.fds_active_sessions'::regclass
    AND c.contype = 'p';

  IF v_pk_cols IS DISTINCT FROM ARRAY['user_id', 'auth_session_id'] THEN
    ALTER TABLE public.fds_active_sessions DROP CONSTRAINT IF EXISTS fds_active_sessions_pkey;
    ALTER TABLE public.fds_active_sessions ADD PRIMARY KEY (user_id, auth_session_id);
  END IF;
END;
$$;

INSERT INTO public.fds_active_sessions (
  user_id, auth_session_id, session_id, session_started_at, invalidated_reason
)
SELECT s.user_id, s.id, s.id::text, s.created_at, 'session_replaced'
FROM auth.sessions s
JOIN public.fds_active_sessions active ON active.user_id = s.user_id
WHERE s.created_at <= active.session_started_at
  AND s.id <> active.auth_session_id
ON CONFLICT (user_id, auth_session_id) DO NOTHING;

COMMENT ON TABLE public.fds_active_sessions IS
  '按目前公網 IP 分組的 Auth sessions。一般帳號最多允許 3 個不同公網 IP；灰名單不限 IP 數；受信任網段豁免 14 日過期限制。';

CREATE OR REPLACE FUNCTION public.fds_check_login_session(
  p_user_id uuid,
  p_auth_session_id uuid,
  p_action text,
  p_ip text,
  p_user_agent text,
  p_email text,
  p_user_name text,
  p_login_method text,
  p_record_login boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_active public.fds_active_sessions%ROWTYPE;
  v_started_at timestamptz;
  v_email text;
  v_ip inet;
  v_ip_text text;
  v_bound_ip text;
  v_ip_key text;
  v_reason text;
  v_event text;
  v_trusted boolean;
  v_method text;
  v_name text;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('register_session', 'verify_session', 'clear_session') THEN
    RAISE EXCEPTION 'invalid_session_action';
  END IF;

  v_method := CASE
    WHEN p_login_method IN ('password', 'sso') THEN p_login_method
    ELSE 'password'
  END;
  v_name := NULLIF(btrim(COALESCE(p_user_name, '')), '');

  IF p_ip IS NOT NULL AND pg_input_is_valid(p_ip, 'inet') AND strpos(p_ip, '/') = 0 THEN
    v_ip := p_ip::inet;
    IF v_ip <<= '::ffff:0:0/96'::inet THEN
      v_ip := '0.0.0.0'::inet + (v_ip - '::ffff:0:0'::inet);
    END IF;
    v_ip_text := host(v_ip);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('fds-login:' || p_user_id::text, 0));

  IF p_action = 'clear_session' THEN
    UPDATE public.fds_active_sessions
    SET invalidated_reason = COALESCE(invalidated_reason, 'signed_out'),
        updated_at = now()
    WHERE user_id = p_user_id
      AND auth_session_id = p_auth_session_id;

    INSERT INTO public.login_log (
      user_id, user_email, user_name, event, login_method, logged_at,
      ip_address, user_agent, session_id
    )
    SELECT
      p_user_id, p_email, v_name, 'logout', v_method, now(),
      v_ip_text, p_user_agent, p_auth_session_id::text
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.login_log
      WHERE user_id = p_user_id
        AND session_id = p_auth_session_id::text
        AND event = 'logout'
    );

    RETURN jsonb_build_object('ok', true);
  END IF;

  SELECT s.created_at, lower(btrim(u.email))
    INTO v_started_at, v_email
  FROM auth.sessions s
  JOIN auth.users u ON u.id = s.user_id
  WHERE s.id = p_auth_session_id
    AND s.user_id = p_user_id
    AND (s.not_after IS NULL OR s.not_after > now());

  -- 這支 token 的 Auth session 已不存在或已過期（自願登出或其他撤銷）。
  IF v_started_at IS NULL THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'signed_out');
  END IF;

  DELETE FROM public.fds_active_sessions active
  WHERE active.user_id = p_user_id
    AND NOT EXISTS (
      SELECT 1 FROM auth.sessions s WHERE s.id = active.auth_session_id
    );

  SELECT * INTO v_active
  FROM public.fds_active_sessions
  WHERE user_id = p_user_id
    AND auth_session_id = p_auth_session_id;

  v_bound_ip := COALESCE(v_ip_text, v_active.bound_ip);
  v_ip_key := COALESCE(v_bound_ip, p_auth_session_id::text);

  SELECT EXISTS (
    SELECT 1
    FROM public.fds_login_trusted_networks
    WHERE v_ip <<= network
  ) INTO v_trusted;

  IF v_active.invalidated_reason IS DISTINCT FROM 'ip_mismatch' THEN
    v_reason := v_active.invalidated_reason;
  END IF;
  IF v_reason IS NULL
     AND p_action = 'verify_session'
     AND v_active.user_id IS NULL
     AND EXISTS (SELECT 1 FROM public.fds_active_sessions WHERE user_id = p_user_id) THEN
    v_reason := 'session_replaced';
  END IF;
  IF v_reason IS NULL
     AND NOT v_trusted
     AND now() - v_started_at >= interval '336 hours' THEN
    v_reason := 'session_expired';
  END IF;

  IF v_reason IS NOT NULL THEN
    IF v_active.user_id IS NOT NULL
       AND v_reason IS DISTINCT FROM 'signed_out' THEN
      UPDATE public.fds_active_sessions
      SET invalidated_reason = v_reason,
          updated_at = now()
      WHERE user_id = p_user_id
        AND auth_session_id = p_auth_session_id
        AND invalidated_reason IS DISTINCT FROM v_reason;
    END IF;

    IF v_reason IS DISTINCT FROM 'signed_out' THEN
      v_event := CASE v_reason
        WHEN 'session_expired' THEN 'forced_logout_session_expired'
        ELSE 'forced_logout_session_replaced'
      END;
      INSERT INTO public.login_log (
        user_id, user_email, user_name, event, login_method, logged_at,
        ip_address, user_agent, session_id
      )
      SELECT
        p_user_id, p_email, v_name, v_event, COALESCE(v_active.login_method, v_method), now(),
        v_ip_text, p_user_agent, p_auth_session_id::text
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.login_log
        WHERE user_id = p_user_id
          AND session_id = p_auth_session_id::text
          AND event = v_event
      );
    END IF;

    RETURN jsonb_build_object('valid', false, 'reason', v_reason);
  END IF;

  INSERT INTO public.fds_active_sessions (
    user_id, session_id, auth_session_id, bound_ip, user_agent,
    session_started_at, login_method, invalidated_reason, last_verified_at, updated_at
  ) VALUES (
    p_user_id, p_auth_session_id::text, p_auth_session_id, v_bound_ip, p_user_agent,
    v_started_at, v_method, NULL, clock_timestamp(), now()
  )
  ON CONFLICT (user_id, auth_session_id) DO UPDATE SET
    bound_ip = EXCLUDED.bound_ip,
    user_agent = COALESCE(EXCLUDED.user_agent, public.fds_active_sessions.user_agent),
    login_method = COALESCE(public.fds_active_sessions.login_method, EXCLUDED.login_method),
    invalidated_reason = NULL,
    last_verified_at = EXCLUDED.last_verified_at,
    updated_at = now();

  IF NOT EXISTS (SELECT 1 FROM public.fds_login_email_graylist WHERE email = v_email) THEN
    -- 按最近活動時間排序不同公網 IP；缺失 IP 每個 Auth session 佔 1 個名額，避免漏傳 header 變成無限登入。
    WITH ranked_ips AS (
      SELECT COALESCE(active.bound_ip, active.auth_session_id::text) AS ip_key
      FROM public.fds_active_sessions active
      JOIN auth.sessions s ON s.id = active.auth_session_id
      WHERE active.user_id = p_user_id
        AND active.invalidated_reason IS NULL
        AND (s.not_after IS NULL OR s.not_after > now())
        AND (
          active.auth_session_id = p_auth_session_id
          OR active.session_started_at > now() - interval '336 hours'
          OR EXISTS (
            SELECT 1
            FROM public.fds_login_trusted_networks trusted
            WHERE CASE
              WHEN active.bound_ip IS NOT NULL AND pg_input_is_valid(active.bound_ip, 'inet')
                THEN active.bound_ip::inet <<= trusted.network
              ELSE false
            END
          )
        )
      GROUP BY 1
      ORDER BY
        (COALESCE(active.bound_ip, active.auth_session_id::text) = v_ip_key) DESC,
        max(active.last_verified_at) DESC,
        1
      OFFSET 3
    )
    UPDATE public.fds_active_sessions active
    SET invalidated_reason = 'session_replaced',
        updated_at = now()
    FROM ranked_ips
    WHERE active.user_id = p_user_id
      AND active.invalidated_reason IS NULL
      AND COALESCE(active.bound_ip, active.auth_session_id::text) = ranked_ips.ip_key;
  END IF;

  IF (p_action = 'register_session' AND p_record_login)
     OR v_active.user_id IS NULL
     OR (v_ip_text IS NOT NULL AND v_active.bound_ip IS DISTINCT FROM v_ip_text) THEN
    INSERT INTO public.login_log (
      user_id, user_email, user_name, event, login_method, logged_at,
      ip_address, user_agent, session_id
    )
    SELECT
      p_user_id,
      p_email,
      v_name,
      'login',
      COALESCE(v_active.login_method, v_method),
      CASE
        WHEN EXISTS (
          SELECT 1
          FROM public.login_log
          WHERE user_id = p_user_id
            AND session_id = p_auth_session_id::text
            AND event = 'login'
        ) THEN now()
        ELSE v_started_at
      END,
      v_ip_text,
      p_user_agent,
      p_auth_session_id::text
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.login_log
      WHERE user_id = p_user_id
        AND session_id = p_auth_session_id::text
        AND event = 'login'
        AND ip_address IS NOT DISTINCT FROM v_ip_text
    );
  END IF;

  IF v_name IS NOT NULL THEN
    UPDATE public.login_log
    SET user_name = v_name
    WHERE user_id = p_user_id
      AND session_id = p_auth_session_id::text
      AND event = 'login'
      AND user_name IS NULL;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'valid', true,
    'sessionId', p_auth_session_id,
    'boundIp', v_bound_ip,
    'sessionStartedAt', v_started_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fds_check_login_session(uuid, uuid, text, text, text, text, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fds_check_login_session(uuid, uuid, text, text, text, text, text, text, boolean)
  TO service_role;

COMMENT ON FUNCTION public.fds_check_login_session(uuid, uuid, text, text, text, text, text, text, boolean) IS
  '允許一般帳號最多 3 個不同公網 IP 同時登入（同 IP 多裝置共用名額）；第 4 個 IP 替換最久未活動 IP；灰名單電郵不限 IP 數；受信任 CIDR 網段豁免 14 日強制過期。';

NOTIFY pgrst, 'reload schema';
