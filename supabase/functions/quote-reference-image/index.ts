import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

/**
 * Quote-reference image search.
 * search: a signed-in admin / uploader / pm uploads one photo. Gemini Embedding 2
 * returns a 1,536-d vector, then fds_match_quote_reference_images does an exact scan.
 * index: pg_cron sends x-worker-secret. Claim a few picture URLs, embed them, and
 * write the vector back. The function is self-contained because the single-file
 * deploy script does not bundle _shared.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MODEL = "gemini-embedding-2";
const DIM = 1536;
const MODEL_LABEL = "gemini-embedding-2@1536";
const MAX_QUERY_BYTES = 1_500_000;
const MAX_INDEX_BYTES = 8 * 1024 * 1024;
const EMBED_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 10_000;
const INDEX_BUDGET_MS = 50_000;
const INDEX_ROUNDS = 3;
const CLAIM_SIZE = 8;

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function stripDataUrl(value: string): string {
  const trimmed = value.trim();
  const marker = ";base64,";
  const at = trimmed.toLowerCase().indexOf(marker);
  if (trimmed.slice(0, 5).toLowerCase() === "data:" && at >= 0) return trimmed.slice(at + marker.length);
  return trimmed;
}

function sniffMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

function projectHost(): string {
  try {
    return new URL(Deno.env.get("SUPABASE_URL") ?? "").hostname.toLowerCase();
  } catch {
    return "";
  }
}

function hostAllowed(hostname: string, ownHost: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false;
  if (host === "cdn.shopify.com") return true;
  if (ownHost && host === ownHost) return true;
  return host.endsWith(".myshopify.com") && !host.endsWith("..myshopify.com") && host !== "myshopify.com" && !host.startsWith(".");
}

function retryableEmbed(message: string): boolean {
  return message === "upstream_timeout" || /^embed_http_(429|5\d\d)$/.test(message);
}

async function embedOnce(apiKey: string, base64: string, mime: string): Promise<number[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EMBED_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:embedContent`,
      {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          content: { parts: [{ inline_data: { mime_type: mime, data: base64 } }] },
          output_dimensionality: DIM,
        }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (res.status === 429 || res.status >= 500) {
      throw new Error(`embed_http_${res.status}`);
    }
    if (!res.ok) {
      throw new Error("embed_failed");
    }
    const values = body?.embedding?.values;
    if (!Array.isArray(values) || values.length !== DIM) {
      throw new Error("embed_dimension");
    }
    const vector = values.map((value: unknown) => Number(value));
    if (vector.some((value: number) => !Number.isFinite(value))) throw new Error("embed_dimension");
    return vector;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw new Error("upstream_timeout");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function embedImage(apiKey: string, base64: string, mime: string): Promise<number[]> {
  try {
    return await embedOnce(apiKey, base64, mime);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!retryableEmbed(message)) throw err;
    await delay(500);
    return await embedOnce(apiKey, base64, mime);
  }
}

async function logUsage(admin: SupabaseClient, entry: {
  userId?: string | null;
  userEmail?: string | null;
  action: string;
}) {
  const { error } = await admin.from("ai_usage_logs").insert({
    source: "quote-reference-image",
    feature: entry.action,
    model: MODEL,
    user_id: entry.userId ?? null,
    user_email: entry.userEmail ?? null,
    prompt_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    meta: { kind: "embedding", dim: DIM, action: entry.action },
  });
  if (error) console.warn("[quote-reference-image] usage log failed:", error.message);
}

type Loaded =
  | { ok: true; bytes: Uint8Array; mime: string }
  | { ok: false; error: string; permanent: boolean };

async function readLimited(res: Response, max: number): Promise<Uint8Array | null> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value?.byteLength) continue;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function loadIndexImage(rawUrl: string, ownHost: string): Promise<Loaded> {
  let current = rawUrl.trim();
  if (!current || current.length > 2000) return { ok: false, error: "invalid_url", permanent: true };
  for (let hop = 0; hop < 3; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      return { ok: false, error: "invalid_url", permanent: true };
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, error: "invalid_url", permanent: true };
    }
    if (parsed.username || parsed.password) return { ok: false, error: "invalid_url", permanent: true };
    if (!hostAllowed(parsed.hostname, ownHost)) return { ok: false, error: "host_not_allowed", permanent: true };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    try {
      const res = await fetch(parsed.toString(), { redirect: "manual", signal: controller.signal });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => undefined);
        if (!location) return { ok: false, error: `not_found:${res.status}`, permanent: true };
        current = new URL(location, parsed).toString();
        continue;
      }
      if (res.status === 404 || res.status === 410 || res.status === 401 || res.status === 403) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, error: `not_found:${res.status}`, permanent: true };
      }
      if (res.status === 429 || res.status >= 500) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, error: `download_http_${res.status}`, permanent: false };
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, error: `download_http_${res.status}`, permanent: true };
      }
      const declared = Number(res.headers.get("content-length") ?? "0");
      if (Number.isFinite(declared) && declared > MAX_INDEX_BYTES) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, error: "too_large", permanent: true };
      }
      const bytes = await readLimited(res, MAX_INDEX_BYTES);
      if (!bytes) return { ok: false, error: "too_large", permanent: true };
      if (bytes.byteLength < 32) return { ok: false, error: "empty_image", permanent: true };
      const mime = sniffMime(bytes);
      if (!mime || !ALLOWED_MIME.has(mime)) return { ok: false, error: "unsupported_image", permanent: true };
      return { ok: true, bytes, mime };
    } catch (err) {
      const aborted = err instanceof Error && err.name === "AbortError";
      return { ok: false, error: aborted ? "download_timeout" : "download_failed", permanent: false };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: "invalid_url", permanent: true };
}

async function upsertImage(
  admin: SupabaseClient,
  urlHash: string,
  values: number[] | null,
  status: "ready" | "failed" | "pending",
  error: string | null,
) {
  const { error: rpcError } = await admin.rpc("fds_quote_image_upsert", {
    p_url_hash: urlHash,
    p_values: values,
    p_model: status === "ready" ? MODEL : null,
    p_status: status,
    p_error: error,
  });
  if (rpcError) throw new Error(rpcError.message);
}

async function claimBatch(admin: SupabaseClient): Promise<Array<{ url_hash: string; image_url: string }>> {
  const { data, error } = await admin.rpc("fds_quote_image_claim", { p_limit: CLAIM_SIZE });
  if (error) throw new Error(error.message);
  if (!Array.isArray(data)) return [];
  return data.flatMap((row) => {
    const urlHash = typeof row?.url_hash === "string" ? row.url_hash : "";
    const imageUrl = typeof row?.image_url === "string" ? row.image_url : "";
    return urlHash && imageUrl ? [{ url_hash: urlHash, image_url: imageUrl }] : [];
  });
}

async function remainingWork(admin: SupabaseClient): Promise<boolean> {
  const { data, error } = await admin
    .from("fds_quote_image_index")
    .select("status, attempts, claimed_at")
    .neq("status", "ready")
    .limit(5000);
  if (error) {
    console.warn("[quote-reference-image] remaining count failed:", error.message);
    return true;
  }
  const staleBefore = Date.now() - 10 * 60 * 1000;
  return (data ?? []).some((row) => {
    if (row.status === "pending") return true;
    if (row.status === "failed" && Number(row.attempts) < 3) return true;
    if (row.status === "processing") {
      const claimedAt = row.claimed_at ? Date.parse(row.claimed_at) : 0;
      return Number.isFinite(claimedAt) && claimedAt < staleBefore;
    }
    return false;
  });
}

async function handleSearch(
  admin: SupabaseClient,
  apiKey: string,
  body: { image_base64?: string; mime_type?: string },
  authHeader: string,
) {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!url || !anonKey || !authHeader.toLowerCase().startsWith("bearer ")) {
    return json({ error: "Unauthorized" }, 401);
  }
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData } = await userClient.auth.getUser();
  const user = userData.user;
  if (!user?.id) return json({ error: "Unauthorized" }, 401);
  const { data: allowed } = await userClient.rpc("bwf_has_role", {
    p_roles: ["admin", "uploader", "pm"],
  });
  if (allowed !== true) return json({ error: "permission_denied" }, 403);

  const mime = String(body.mime_type ?? "").toLowerCase();
  if (!ALLOWED_MIME.has(mime)) return json({ error: "unsupported_image" }, 400);
  const raw = stripDataUrl(String(body.image_base64 ?? "")).replace(/\s/g, "");
  if (!raw) return json({ error: "image_required" }, 400);
  if (Math.floor(raw.length * 0.75) > MAX_QUERY_BYTES) return json({ error: "image_too_large" }, 400);

  let values: number[];
  try {
    values = await embedImage(apiKey, raw, mime);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message === "upstream_timeout") return json({ error: "upstream_timeout" }, 504);
    if (message === "embed_dimension") return json({ error: "embedding_dimension" }, 502);
    console.warn("[quote-reference-image] embed failed:", message);
    return json({ error: "embed_failed" }, 502);
  }

  await logUsage(admin, { userId: user.id, userEmail: user.email ?? null, action: "search" }).catch((err) => {
    console.warn("[quote-reference-image] usage log error:", err instanceof Error ? err.message : String(err));
  });

  const { data, error } = await userClient.rpc("fds_match_quote_reference_images", {
    p_values: values,
    p_limit: 150,
  });
  if (error) {
    console.warn("[quote-reference-image] match failed:", error.message);
    if (error.message.includes("permission_denied")) return json({ error: "permission_denied" }, 403);
    if (error.message.includes("embedding_dimension")) return json({ error: "embedding_dimension" }, 400);
    return json({ error: "search_failed" }, 400);
  }
  const payload = (data ?? {}) as { indexed?: number; pending?: number; quotes?: unknown };
  const indexed = Number(payload.indexed ?? 0);
  const pending = Number(payload.pending ?? 0);
  const quotes = Array.isArray(payload.quotes) ? payload.quotes : [];
  const response = {
    model: MODEL_LABEL,
    dim: DIM,
    query_vector: values,
    indexed,
    pending,
    quotes,
  };
  if (indexed <= 0) return json({ error: "index_empty", ...response }, 409);
  return json(response);
}

async function handleIndex(admin: SupabaseClient, apiKey: string, secret: string) {
  if (!secret) return json({ error: "Unauthorized" }, 401);
  const { data: ok, error: verifyError } = await admin.rpc("fds_worker_verify_secret", { p_secret: secret });
  if (verifyError || ok !== true) return json({ error: "Unauthorized" }, 401);

  const ownHost = projectHost();
  const deadline = Date.now() + INDEX_BUDGET_MS;
  let claimed = 0;
  let ready = 0;
  let failed = 0;

  for (let round = 0; round < INDEX_ROUNDS && Date.now() < deadline - 2_000; round += 1) {
    let rows: Array<{ url_hash: string; image_url: string }>;
    try {
      rows = await claimBatch(admin);
    } catch (err) {
      console.warn("[quote-reference-image] claim failed:", err instanceof Error ? err.message : String(err));
      return json({ error: "claim_failed", claimed, ready, failed }, 500);
    }
    if (rows.length === 0) break;
    claimed += rows.length;

    for (const row of rows) {
      if (Date.now() >= deadline) {
        await upsertImage(admin, row.url_hash, null, "pending", null).catch((err) => {
          console.warn("[quote-reference-image] release failed:", err instanceof Error ? err.message : String(err));
        });
        continue;
      }
      try {
        const loaded = await loadIndexImage(row.image_url, ownHost);
        if (!loaded.ok) {
          await upsertImage(admin, row.url_hash, null, "failed", loaded.error);
          failed += 1;
          continue;
        }
        const values = await embedImage(apiKey, bytesToBase64(loaded.bytes), loaded.mime);
        await upsertImage(admin, row.url_hash, values, "ready", null);
        ready += 1;
        await logUsage(admin, { action: "index" }).catch(() => undefined);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const code = message === "upstream_timeout"
          ? "embed_timeout"
          : message === "embed_dimension"
            ? "embed_dimension"
            : retryableEmbed(message)
              ? message
              : message.startsWith("embed_") || message.startsWith("download_")
                ? message
                : "embed_failed";
        await upsertImage(admin, row.url_hash, null, "failed", code).catch((upsertErr) => {
          console.warn("[quote-reference-image] upsert failed:", upsertErr instanceof Error ? upsertErr.message : String(upsertErr));
        });
        failed += 1;
      }
    }
  }

  const remaining = await remainingWork(admin);
  return json({ claimed, ready, failed, remaining });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const apiKey = Deno.env.get("GEMINI_API_KEY") ?? "";
  if (!url || !serviceKey) return json({ error: "misconfigured" }, 500);
  if (!apiKey) return json({ error: "GEMINI_API_KEY 未設定" }, 500);

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let body: { action?: string; image_base64?: string; mime_type?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const secret = req.headers.get("x-worker-secret") ?? "";
  const action = typeof body.action === "string" && body.action
    ? body.action
    : secret
      ? "index"
      : "search";
  if (action === "index") return handleIndex(admin, apiKey, secret);
  if (action !== "search") return json({ error: "unknown_action" }, 400);
  return handleSearch(admin, apiKey, body, req.headers.get("Authorization") ?? "");
});
