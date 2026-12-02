import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { pmsProjectUrl, pmsServiceRoleKey } from "../_shared/pmsProject.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DEFAULT_APP_URL = "https://www.bwteam-furniture.com";
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizeIpAddress(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 128);
}

function resolveAppBaseUrl(): string {
  const raw = (Deno.env.get("FDS_APP_URL") ?? "").trim().replace(/\/+$/, "");
  if (!raw) return DEFAULT_APP_URL;
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
}

function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function authSessionIdFromAccessToken(token: string): string | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const payload = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    const sessionId = payload?.session_id;
    if (typeof sessionId === "string" && UUID_RE.test(sessionId)) return sessionId;
  } catch {
    return null;
  }
  return null;
}

async function handleExchange(
  req: Request,
  supabaseUrl: string,
  serviceKey: string,
  token: string,
) {
  const trimmed = token.trim();
  if (!trimmed) {
    return json({ error: "缺少登入連結驗證碼" }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const tokenHash = await sha256Hex(trimmed);
  const { data: linkRow, error: linkErr } = await admin
    .from("supplier_login_links")
    .select("id, email, factory_id, auth_user_id, expires_at, revoked_at, use_count")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (linkErr) {
    console.error("[invite-supplier] exchange lookup failed:", linkErr.message);
    return json({ error: "驗證連結失敗，請稍後再試" }, 500);
  }

  if (!linkRow || linkRow.revoked_at) {
    return json({ error: "登入連結無效或已撤銷，請聯絡職員重新產生連結" }, 401);
  }

  if (new Date(linkRow.expires_at).getTime() <= Date.now()) {
    return json({ error: "登入連結已過期（超過 7 天），請聯絡職員重新產生連結" }, 401);
  }

  const email = String(linkRow.email ?? "").trim().toLowerCase();
  const { data: profile } = await admin
    .from("platform_user_profiles")
    .select("role, active, display_name")
    .eq("email", email)
    .maybeSingle();

  if (!profile?.active || String(profile.role ?? "").toLowerCase() !== "supplier") {
    return json({ error: "此廠家帳號已停用，請聯絡職員" }, 403);
  }

  const { data: supplierLogin } = await admin
    .from("supplier_logins")
    .select("active")
    .eq("email", email)
    .eq("factory_id", linkRow.factory_id)
    .maybeSingle();

  if (!supplierLogin?.active) {
    return json({ error: "此廠家帳號已停用，請聯絡職員" }, 403);
  }

  const { data: generated, error: genErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });

  if (genErr || !generated?.properties?.hashed_token) {
    console.error("[invite-supplier] generateLink failed:", genErr?.message);
    return json({ error: "無法建立登入工作階段，請稍後再試" }, 500);
  }

  const otpClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: sessionData, error: verifyErr } = await otpClient.auth.verifyOtp({
    type: "email",
    token_hash: generated.properties.hashed_token,
  });

  if (verifyErr || !sessionData.session) {
    console.error("[invite-supplier] verifyOtp failed:", verifyErr?.message);
    return json({ error: "無法完成登入驗證，請稍後再試" }, 500);
  }

  const session = sessionData.session;
  const user = sessionData.user;
  const authSessionId = authSessionIdFromAccessToken(session.access_token);
  const resolvedUserId = user?.id ?? linkRow.auth_user_id;

  if (authSessionId && resolvedUserId) {
    const { error: sessionErr } = await admin.rpc("fds_check_login_session", {
      p_user_id: resolvedUserId,
      p_auth_session_id: authSessionId,
      p_action: "register_session",
      p_ip: normalizeIpAddress(req.headers.get("cf-connecting-ip")),
      p_user_agent: req.headers.get("user-agent")?.slice(0, 512) ?? null,
      p_email: email,
      p_user_name: profile.display_name ?? null,
      p_login_method: "password",
      p_record_login: true,
    });
    if (sessionErr) {
      console.warn("[invite-supplier] session register failed:", sessionErr.message);
    }
  }

  await admin
    .from("supplier_login_links")
    .update({
      last_used_at: new Date().toISOString(),
      use_count: (Number(linkRow.use_count) || 0) + 1,
    })
    .eq("id", linkRow.id);

  return json({
    ok: true,
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: session.expires_in,
    expires_at: session.expires_at,
    token_type: session.token_type,
    user: {
      id: user?.id,
      email: user?.email,
      user_metadata: user?.user_metadata ?? {},
    },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !anon || !serviceKey) {
    return json({ error: "Missing Supabase env" }, 500);
  }

  let body: {
    action?: string;
    token?: string;
    email?: string;
    factory_id?: string;
    factory_name?: string;
    factory_code?: string;
    display_name?: string;
  } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  if (body.action === "exchange") {
    return handleExchange(req, url, serviceKey, String(body.token ?? ""));
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user?.email) return json({ error: "Unauthorized" }, 401);

  const { data: caller } = await userClient
    .from("platform_user_profiles")
    .select("role, active")
    .ilike("email", userData.user.email)
    .maybeSingle();
  const callerRole = String(caller?.role ?? "").toLowerCase();
  if (!caller?.active || (callerRole !== "admin" && callerRole !== "uploader")) {
    return json({ error: "只有管理員或上載同事可以邀請廠家" }, 403);
  }

  const email = body.email?.trim().toLowerCase() ?? "";
  const factoryId = body.factory_id?.trim() ?? "";
  const factoryName = body.factory_name?.trim() ?? "";
  const factoryCode = body.factory_code?.trim() || null;
  const displayName = body.display_name?.trim() || factoryName || email.split("@")[0];
  if (!email.includes("@") || email.includes(" ") || !factoryId) {
    return json({ error: "請填電郵和廠家" }, 400);
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  // supplier_logins.factory_name must be the real PMS factory name, not the
  // internal directory label (e.g. "1.向氏 QXS"). Code comes from PMS too.
  let storedFactoryName = factoryName;
  let storedFactoryCode = factoryCode;
  const pmsKey = pmsServiceRoleKey();
  if (pmsKey) {
    const pms = createClient(pmsProjectUrl(), pmsKey, { auth: { persistSession: false } });
    const { data: factory } = await pms
      .from("factories")
      .select("factory_name, factory_eng_name, factory_code")
      .eq("id", factoryId)
      .maybeSingle();
    const realName = String(factory?.factory_name ?? "").trim();
    if (realName) storedFactoryName = realName;
    if (!storedFactoryCode) storedFactoryCode = String(factory?.factory_code ?? "").trim() || null;
  }

  const { data: existing } = await admin
    .from("platform_user_profiles")
    .select("role")
    .eq("email", email)
    .maybeSingle();
  const existingRole = String(existing?.role ?? "").toLowerCase();
  if (existingRole && existingRole !== "supplier") {
    return json({ error: "這電郵已是職員或客戶帳號" }, 409);
  }

  // Ensure the Supabase Auth user exists without sending mail.
  let alreadyRegistered = false;
  let link = await admin.auth.admin.generateLink({ type: "invite", email });
  if (link.error && /already|registered|exists/i.test(link.error.message)) {
    alreadyRegistered = true;
    link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  }
  if (link.error) {
    return json({ error: link.error.message }, 500);
  }
  const authUserId = link.data?.user?.id ?? null;

  const { error: profileError } = await admin.from("platform_user_profiles").upsert(
    {
      email,
      display_name: storedFactoryName || displayName,
      role: "supplier",
      source: "supplier",
      active: true,
      ...(authUserId ? { auth_user_id: authUserId } : {}),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "email" },
  );
  if (profileError) return json({ error: profileError.message }, 500);

  const { error: loginError } = await admin.from("supplier_logins").upsert(
    {
      email,
      factory_id: factoryId,
      factory_name: storedFactoryName,
      factory_code: storedFactoryCode,
      active: true,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "email" },
  );
  if (loginError) return json({ error: loginError.message }, 500);

  // Issue a 7-day reusable login token stored as SHA-256 hash.
  const rawToken = generateToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();

  const { error: tokenErr } = await admin.from("supplier_login_links").insert({
    token_hash: tokenHash,
    email,
    factory_id: factoryId,
    auth_user_id: authUserId,
    created_by: userData.user.id,
    expires_at: expiresAt,
  });
  if (tokenErr) return json({ error: tokenErr.message }, 500);

  const actionLink = `${resolveAppBaseUrl()}/auth/supplier-link?token=${encodeURIComponent(rawToken)}`;

  return json({
    ok: true,
    email,
    invited: !alreadyRegistered,
    already_registered: alreadyRegistered,
    email_sent: false,
    action_link: actionLink,
    expires_at: expiresAt,
  });
});
