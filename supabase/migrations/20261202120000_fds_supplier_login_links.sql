-- 廠家 7 天有效可重複登入連結（中繼 token，避免 Supabase 原生 magiclink 一次性消耗與 1 小時過期限制）。
-- 資料庫只存 token 的 SHA-256 雜湊，不存明文；僅 service_role 可讀寫。

CREATE TABLE IF NOT EXISTS public.supplier_login_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  email text NOT NULL,
  factory_id text NOT NULL,
  auth_user_id uuid,
  created_by uuid,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  use_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS supplier_login_links_email_idx
  ON public.supplier_login_links (email, created_at DESC);

CREATE INDEX IF NOT EXISTS supplier_login_links_expires_at_idx
  ON public.supplier_login_links (expires_at);

ALTER TABLE public.supplier_login_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.supplier_login_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.supplier_login_links TO service_role;

COMMENT ON TABLE public.supplier_login_links IS
  '廠家 7 天有效可重複使用的登入連結雜湊（由 invite-supplier 建立與換發 session）。';

NOTIFY pgrst, 'reload schema';
