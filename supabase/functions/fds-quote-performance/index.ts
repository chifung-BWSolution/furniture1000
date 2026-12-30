import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { isSafeEmail, sendEmail } from "../_shared/email.ts";
import {
  FURNITURE_PRODUCTION_REF,
  pmsKeyMissingError,
  pmsProjectUrl,
  pmsServiceRoleKey,
} from "../_shared/pmsProject.ts";
import {
  computeQuotePerformanceReport,
  type FdsStaffMember,
  type QuotePerformanceReport,
  type RawPitchingRow,
  type RawProjectRow,
} from "../_shared/quotePerformance.ts";
import { buildQuotePerformanceEmail } from "../_shared/quotePerformanceEmail.ts";
import { loadNotificationRule } from "../_shared/notificationRules.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-worker-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEFAULT_RECIPIENTS = [
  "franco.kaffa@gmail.com",
  "angel.kaffa@gmail.com",
  "cfb.system@chifung.net",
];

const PAGE_SIZE = 1000;
const CHUNK_SIZE = 200;
const MAX_PAGES = 30;
const LOOKBACK_BUFFER_DAYS = 365;
const DAY_MS = 86_400_000;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getConfiguredRecipients(): string[] {
  const raw = Deno.env.get("FDS_QUOTE_PERFORMANCE_RECIPIENTS")?.trim();
  if (!raw) return [...DEFAULT_RECIPIENTS];
  const parsed = raw
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter((s) => isSafeEmail(s));
  return parsed.length > 0
    ? [...new Set(parsed.map((s) => s.toLowerCase()))]
    : [...DEFAULT_RECIPIENTS];
}

function resolveRecipients(rawTo: unknown): string[] {
  const defaults = getConfiguredRecipients();
  if (rawTo == null || rawTo === "") return defaults;
  const list = Array.isArray(rawTo) ? rawTo : [rawTo];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const trimmed = String(item ?? "").trim();
    if (!trimmed) continue;
    if (!isSafeEmail(trimmed)) {
      throw new Error(`Invalid recipient email: ${trimmed}`);
    }
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(lower);
  }
  return out.length > 0 ? out : defaults;
}

async function authorizeCaller(
  req: Request,
  admin: SupabaseClient,
  action: string,
): Promise<{ ok: true; isCron: boolean } | { ok: false; response: Response }> {
  const workerSecret = req.headers.get("x-worker-secret");
  if (workerSecret !== null) {
    const secret = workerSecret.trim();
    if (!secret) {
      return { ok: false, response: jsonResponse({ error: "Unauthorized" }, 401) };
    }
    const { data, error } = await admin.rpc("fds_worker_verify_secret", {
      p_secret: secret,
    });
    if (error || data !== true) {
      return { ok: false, response: jsonResponse({ error: "Unauthorized" }, 401) };
    }
    return { ok: true, isCron: true };
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const jwt = authHeader.match(/^Bearer\s+(\S+)$/i)?.[1]?.trim() ?? "";
  if (!jwt) {
    return { ok: false, response: jsonResponse({ error: "Unauthorized" }, 401) };
  }

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!url || !anonKey) {
    return {
      ok: false,
      response: jsonResponse({ error: "SUPABASE_ANON_KEY is not configured" }, 500),
    };
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(jwt);
  if (userError || !userData.user?.id) {
    return { ok: false, response: jsonResponse({ error: "Unauthorized" }, 401) };
  }

  const requiredRoles =
    action === "send_weekly"
      ? ["admin"]
      : ["admin", "pm", "uploader", "designer"];

  const { data: allowed, error: roleError } = await userClient.rpc("bwf_has_role", {
    p_roles: requiredRoles,
  });
  if (roleError || allowed !== true) {
    return {
      ok: false,
      response: jsonResponse({ error: "permission_denied" }, 403),
    };
  }

  return { ok: true, isCron: false };
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function loadQuotePerformanceReport(
  admin: SupabaseClient,
  pmsAdmin: SupabaseClient,
  asOf = new Date(),
): Promise<QuotePerformanceReport> {
  // 1. Resolve BWF team ids dynamically from PMS.
  const { data: teams, error: teamError } = await pmsAdmin
    .from("team_types")
    .select("id")
    .eq("is_bwf", true);
  if (teamError) throw new Error(`Failed to load BWF teams: ${teamError.message}`);
  const teamIds = (teams ?? []).map((t) => String(t.id ?? "")).filter(Boolean);
  if (teamIds.length === 0) {
    return computeQuotePerformanceReport({
      staff: [],
      pitchings: [],
      projects: [],
      asOf,
    });
  }

  // 2. Load the active BWF PM staff members.
  const { data: staffRows, error: staffError } = await pmsAdmin
    .from("staff")
    .select("id, name, full_name, email")
    .eq("position", "PM")
    .eq("status", "Active")
    .in("n_team_type_id", teamIds)
    .order("name", { ascending: true });
  if (staffError) throw new Error(`Failed to load BWF staff: ${staffError.message}`);

  const staff: FdsStaffMember[] = (staffRows ?? [])
    .map((row) => ({
      id: String(row.id ?? ""),
      name: String(row.name ?? "").trim(),
      full_name: row.full_name ? String(row.full_name).trim() : null,
      email: row.email ? String(row.email).trim() : null,
    }))
    .filter((s) => s.id && s.name);

  if (staff.length === 0) {
    return computeQuotePerformanceReport({
      staff: [],
      pitchings: [],
      projects: [],
      asOf,
    });
  }

  const staffIds = staff.map((s) => s.id);
  const cutoffIso = new Date(asOf.getTime() - LOOKBACK_BUFFER_DAYS * DAY_MS).toISOString();

  // 3. Page through bwf_pitchings for active FDS PMs within the lookback window.
  const pitchings: RawPitchingRow[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const { data, error } = await pmsAdmin
      .from("bwf_pitchings")
      .select(
        "id, pitching_code, pitching_name, real_customer_display_name, real_customer_name, main_pm_id, pitching_stages, enquiry_date, created_date, estimated_income",
      )
      .in("main_pm_id", staffIds)
      .or(
        `enquiry_date.gte.${cutoffIso},and(enquiry_date.is.null,created_date.gte.${cutoffIso})`,
      )
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Failed to load bwf_pitchings: ${error.message}`);
    const batch = data ?? [];
    for (const r of batch) {
      pitchings.push({
        id: String(r.id),
        pitching_code: r.pitching_code ? String(r.pitching_code) : null,
        pitching_name: r.pitching_name ? String(r.pitching_name) : null,
        customer_name:
          String(r.real_customer_display_name ?? "").trim() ||
          String(r.real_customer_name ?? "").trim() ||
          null,
        main_pm_id: r.main_pm_id ? String(r.main_pm_id) : null,
        pitching_stages: r.pitching_stages ? String(r.pitching_stages) : null,
        enquiry_date: r.enquiry_date ? String(r.enquiry_date) : null,
        created_date: r.created_date ? String(r.created_date) : null,
        estimated_income: r.estimated_income ?? null,
      });
    }
    if (batch.length < PAGE_SIZE) break;
  }

  const pitchingIds = [...new Set(pitchings.map((p) => p.id).filter(Boolean))];
  const projects: RawProjectRow[] = [];
  const quoteIdByPitchingId = new Map<string, string>();

  // 4. Load matching bwf_projects from PMS and quote_id links from FDS in chunks.
  for (const chunk of chunkArray(pitchingIds, CHUNK_SIZE)) {
    const [projRes, quoteRes] = await Promise.all([
      pmsAdmin
        .from("bwf_projects")
        .select("id, bwf_pitching_id, created_date, project_name")
        .in("bwf_pitching_id", chunk),
      admin
        .from("bwf_quote")
        .select("quote_id, bwf_pitching_id, modified_date")
        .in("bwf_pitching_id", chunk)
        .neq("status", "回收桶")
        .order("modified_date", { ascending: false, nullsFirst: false }),
    ]);

    if (projRes.error) {
      throw new Error(`Failed to load bwf_projects: ${projRes.error.message}`);
    }
    for (const p of projRes.data ?? []) {
      projects.push({
        id: String(p.id),
        bwf_pitching_id: p.bwf_pitching_id ? String(p.bwf_pitching_id) : null,
        created_date: p.created_date ? String(p.created_date) : null,
        project_name: p.project_name ? String(p.project_name).trim() : null,
      });
    }

    if (quoteRes.error) {
      console.warn("[fds-quote-performance] bwf_quote lookup failed:", quoteRes.error.message);
    } else {
      for (const q of quoteRes.data ?? []) {
        const pid = q.bwf_pitching_id ? String(q.bwf_pitching_id) : "";
        const qid = q.quote_id ? String(q.quote_id).trim() : "";
        if (pid && qid && !quoteIdByPitchingId.has(pid)) {
          quoteIdByPitchingId.set(pid, qid);
        }
      }
    }
  }

  return computeQuotePerformanceReport({
    staff,
    pitchings,
    projects,
    quoteIdByPitchingId,
    asOf,
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders, status: 200 });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const pmsServiceKey = pmsServiceRoleKey();
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: "Server misconfigured" }, 500);
  }
  if (!pmsServiceKey) {
    return jsonResponse({ error: pmsKeyMissingError() }, 500);
  }

  let body: Record<string, unknown> = {};
  try {
    const text = await req.text();
    if (text.trim()) {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    }
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const action = body.action === "send_weekly" ? "send_weekly" : "report";

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const auth = await authorizeCaller(req, admin, action);
  if (!auth.ok) return auth.response;

  const pmsAdmin = createClient(pmsProjectUrl(), pmsServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    if (action === "report") {
      const report = await loadQuotePerformanceReport(admin, pmsAdmin);
      return jsonResponse({ ok: true, report });
    }

    // action === "send_weekly"
    const isCron = auth.isCron || body.source === "cron";
    const allowDev = Deno.env.get("FDS_QUOTE_PERFORMANCE_WEEKLY_ALLOW_DEV") === "true";
    const isProd = supabaseUrl.includes(FURNITURE_PRODUCTION_REF);
    if (isCron && !isProd && !allowDev) {
      return jsonResponse({
        ok: true,
        status: "skipped",
        reason: "weekly_dev_disabled",
      });
    }

    const notificationRule = await loadNotificationRule(admin, "quote_performance_weekly");
    if (isCron && notificationRule && (!notificationRule.is_active || !notificationRule.send_email)) {
      return jsonResponse({
        ok: true,
        status: "skipped",
        reason: "rule_disabled",
      });
    }

    let recipients: string[];
    try {
      const ruleRecipients = notificationRule?.recipients?.length
        ? notificationRule.recipients
        : undefined;
      recipients = resolveRecipients(body.to ?? ruleRecipients);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Invalid recipients" },
        400,
      );
    }

    const dryRun = body.dry_run === true || body.preview === true;
    const isTest = body.test === true;
    const force = body.force === true;
    const skipIdempotency = body.skip_idempotency === true || isTest;

    const report = await loadQuotePerformanceReport(admin, pmsAdmin);
    const emailContent = buildQuotePerformanceEmail(report, { isTest });

    if (dryRun) {
      return jsonResponse({
        ok: true,
        dry_run: true,
        report_date: report.as_of_date,
        recipients,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
        report,
      });
    }

    const results: Array<{
      recipient: string;
      status: "sent" | "skipped_already_sent" | "failed";
      provider?: string;
      provider_id?: string | null;
      error?: string;
    }> = [];

    for (const recipient of recipients) {
      if (!skipIdempotency && !force) {
        const { data: existingRun } = await admin
          .from("fds_quote_performance_email_runs")
          .select("status, provider, provider_id")
          .eq("report_date", report.as_of_date)
          .eq("recipient", recipient)
          .maybeSingle();

        if ((existingRun as { status?: string } | null)?.status === "sent") {
          results.push({
            recipient,
            status: "skipped_already_sent",
            provider: (existingRun as { provider?: string }).provider,
            provider_id:
              (existingRun as { provider_id?: string | null }).provider_id ?? null,
          });
          continue;
        }
      }

      if (!skipIdempotency) {
        await admin.from("fds_quote_performance_email_runs").upsert(
          {
            report_date: report.as_of_date,
            recipient,
            status: "pending",
            error: null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "report_date,recipient" },
        );
      }

      try {
        const sent = await sendEmail({
          to: [recipient],
          subject: emailContent.subject,
          html: emailContent.html,
          text: emailContent.text,
        });

        if (!skipIdempotency) {
          await admin.from("fds_quote_performance_email_runs").upsert(
            {
              report_date: report.as_of_date,
              recipient,
              status: "sent",
              provider: sent.provider,
              provider_id: sent.id,
              error: null,
              sent_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
            { onConflict: "report_date,recipient" },
          );
        }

        await admin.from("email_notification_logs").insert({
          recipient,
          notification_type: "quote_performance_weekly",
          status: "success",
          provider: sent.provider,
          message_id: sent.id,
          payload: {
            report_date: report.as_of_date,
            test: isTest,
            source: isCron ? "cron" : "manual",
          },
        });

        results.push({
          recipient,
          status: "sent",
          provider: sent.provider,
          provider_id: sent.id,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);

        if (!skipIdempotency) {
          await admin.from("fds_quote_performance_email_runs").upsert(
            {
              report_date: report.as_of_date,
              recipient,
              status: "failed",
              error: msg.slice(0, 1000),
              updated_at: new Date().toISOString(),
            },
            { onConflict: "report_date,recipient" },
          );
        }

        await admin.from("email_notification_logs").insert({
          recipient,
          notification_type: "quote_performance_weekly",
          status: "failed",
          error_message: msg.slice(0, 1000),
          payload: {
            report_date: report.as_of_date,
            test: isTest,
            source: isCron ? "cron" : "manual",
          },
        });

        results.push({
          recipient,
          status: "failed",
          error: msg,
        });
      }
    }

    const allSucceeded = results.every((r) => r.status !== "failed");
    return jsonResponse(
      {
        ok: allSucceeded,
        report_date: report.as_of_date,
        recipients,
        subject: emailContent.subject,
        results,
      },
      allSucceeded ? 200 : 500,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Quote performance failed";
    console.error("[fds-quote-performance]", message);
    return jsonResponse({ error: message }, 500);
  }
});
