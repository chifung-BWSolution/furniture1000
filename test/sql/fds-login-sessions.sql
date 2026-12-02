-- Run after the FDS multi-IP session migration. Fixtures are rolled back.
BEGIN;

DO $$
DECLARE
  account_id uuid := gen_random_uuid();
  gray_id uuid := gen_random_uuid();
  account_email text := account_id::text || '@example.test';
  gray_email text := gray_id::text || '@example.test';
  sessions uuid[] := ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 7));
  gray_sessions uuid[] := ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 5));
  result jsonb;
  i integer;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (account_id, account_email), (gray_id, gray_email);
  INSERT INTO auth.sessions (id, user_id, created_at)
  SELECT id, account_id, now() - CASE WHEN slot >= 6 THEN interval '15 days' ELSE interval '1 hour' END
  FROM unnest(sessions) WITH ORDINALITY AS fixture(id, slot)
  UNION ALL
  SELECT id, gray_id, now() - CASE WHEN slot = 5 THEN interval '15 days' ELSE interval '1 hour' END
  FROM unnest(gray_sessions) WITH ORDINALITY AS fixture(id, slot);

  INSERT INTO public.fds_login_email_graylist (email) VALUES (gray_email);
  INSERT INTO public.fds_login_trusted_networks (network) VALUES ('2001:db8:551::/48')
  ON CONFLICT DO NOTHING;

  FOR i IN 1..5 LOOP
    result := public.fds_check_login_session(
      account_id, sessions[i], 'register_session',
      CASE WHEN i = 2 THEN '::ffff:192.0.2.1' ELSE '192.0.2.' || i END,
      NULL, gray_email, NULL, 'password', true
    );
    ASSERT result->>'valid' = 'true', 'New sessions should register';
    IF i = 4 THEN
      ASSERT (
        SELECT count(*) FROM public.fds_active_sessions
        WHERE user_id = account_id AND invalidated_reason IS NULL
      ) = 4, 'Two devices on one IP must share a slot';
    END IF;
  END LOOP;

  ASSERT (
    SELECT count(*) FROM public.fds_active_sessions
    WHERE user_id = account_id AND invalidated_reason = 'session_replaced'
      AND auth_session_id IN (sessions[1], sessions[2])
  ) = 2, 'Fourth IP must replace the least recently active IP, including all devices';

  result := public.fds_check_login_session(account_id, sessions[1], 'register_session', '192.0.2.1', NULL, gray_email, NULL, 'password', false);
  ASSERT result->>'reason' = 'session_replaced', 'An evicted Auth session cannot re-register';

  PERFORM public.fds_check_login_session(account_id, sessions[3], 'clear_session', NULL, NULL, NULL, NULL, 'password', false);
  result := public.fds_check_login_session(account_id, sessions[4], 'verify_session', '192.0.2.40', NULL, NULL, NULL, 'password', false);
  ASSERT result->>'valid' = 'true' AND result->>'boundIp' = '192.0.2.40', 'A surviving device can change IP';
  result := public.fds_check_login_session(account_id, sessions[3], 'verify_session', '192.0.2.3', NULL, NULL, NULL, 'password', false);
  ASSERT result->>'reason' = 'signed_out', 'Signing out clears only that session';

  -- A brand-new login where verify_session races ahead of register_session must be accepted.
  DECLARE
    fresh_session uuid := gen_random_uuid();
  BEGIN
    INSERT INTO auth.sessions (id, user_id, created_at)
    VALUES (fresh_session, account_id, now() + interval '1 second');
    result := public.fds_check_login_session(account_id, fresh_session, 'verify_session', '192.0.2.40', NULL, NULL, NULL, 'password', false);
    ASSERT result->>'valid' = 'true', 'Fresh session verified before register_session must not be rejected';
  END;

  result := public.fds_check_login_session(account_id, sessions[6], 'register_session', '2001:db8:551::1', NULL, NULL, NULL, 'sso', false);
  ASSERT result->>'valid' = 'true', 'Trusted range bypasses the age limit for a regular account';
  result := public.fds_check_login_session(account_id, sessions[6], 'verify_session', '2001:db8:552::1', NULL, NULL, NULL, 'sso', false);
  ASSERT result->>'reason' = 'session_expired', 'Age limit applies after leaving the trusted range';
  result := public.fds_check_login_session(account_id, sessions[7], 'register_session', NULL, NULL, NULL, NULL, 'sso', false);
  ASSERT result->>'reason' = 'session_expired', 'Missing IP cannot grant the trusted network exemption';

  FOR i IN 1..4 LOOP
    PERFORM public.fds_check_login_session(gray_id, gray_sessions[i], 'register_session', '198.51.100.' || i, NULL, account_email, NULL, 'password', false);
  END LOOP;
  ASSERT (
    SELECT count(*) FROM public.fds_active_sessions
    WHERE user_id = gray_id AND invalidated_reason IS NULL
  ) = 4, 'Graylist uses the Auth email and permits more than three IPs';

  result := public.fds_check_login_session(gray_id, gray_sessions[5], 'register_session', '198.51.100.5', NULL, NULL, NULL, 'password', false);
  ASSERT result->>'reason' = 'session_expired', 'Graylist does not exempt sessions outside trusted networks';
  result := public.fds_check_login_session(gray_id, gray_sessions[5], 'register_session', '2001:db8:551::5', NULL, NULL, NULL, 'password', false);
  ASSERT result->>'valid' = 'true', 'Trusted range also bypasses the age limit for graylisted accounts';

  ASSERT NOT has_table_privilege('authenticated', 'public.fds_login_email_graylist', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.fds_login_trusted_networks', 'INSERT')
    AND NOT has_function_privilege('authenticated', 'public.fds_check_login_session(uuid,uuid,text,text,text,text,text,text,boolean)', 'EXECUTE'),
    'Clients cannot modify exemptions or call the guard directly';
END;
$$;

ROLLBACK;
