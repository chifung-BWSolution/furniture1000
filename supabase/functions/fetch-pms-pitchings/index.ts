import { translateQuoteEmail } from "../_shared/translateQuoteEmail.ts";
import { draftQuoteEmailWithAi } from "../_shared/draftQuoteEmail.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { pmsKeyMissingError, pmsProjectUrl, pmsServiceRoleKey } from "../_shared/pmsProject.ts";
import { fetchPresentationLookup } from "../_shared/presentationLookup.ts";
import { defaultQuoteEmailClosing, defaultQuoteEmailPhone } from "../_shared/quoteEmailFooter.ts";
import { resolveQuoteEmailFooter } from "../_shared/resolveQuoteEmailFooter.ts";
import { isMissingOtcStaffColumn, reportProjectManagerFilterKey } from "../_shared/reportProjectManager.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** SLA window used for 剩餘天數 (enquiry_date + 45 days; 過了即不成功). */
const ENQUIRY_SLA_DAYS = 45;
const DAY_MS = 24 * 60 * 60 * 1000;

const WON_STAGE_RE = /^(confirmed(\s*project)?|won|得標|已確認|成功)$/i;
const CLOSED_STAGE_RE = /^(case\s*closed|closed|lost|結案|失敗|不成功)$/i;

function isWonStage(stage: string | null | undefined): boolean {
  const s = stage?.trim();
  return Boolean(s && WON_STAGE_RE.test(s));
}

function isClosedStage(stage: string | null | undefined): boolean {
  const s = stage?.trim();
  return Boolean(s && !isWonStage(s) && CLOSED_STAGE_RE.test(s));
}

/** Same industry collection as fetch-pms-pitching-quote-defaults / 客戶產業 *. */
const INDUSTRY_COLLECTION_ID = "4f5de598-2dcb-45a6-a106-9d933e9a8007";

const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 150;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeIlike(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/** 分區名稱含傢俬／家具（含「家俬」異體）才算可帶入的傢俬明細。 */
const FURNITURE_SECTION_NAME = /傢俬|傢私|家俬|家具|furniture/i;

function isFurnitureSectionName(name: string | null | undefined): boolean {
  return FURNITURE_SECTION_NAME.test(name || "");
}

/** 有至少一列傢俬分區明細的 QMS 報價 id。分區名稱先粗篩，再用同一規則確認。 */
async function quotationIdsWithFurnitureItems(
  pmsAdmin: ReturnType<typeof createClient>,
): Promise<string[]> {
  const orFilter = ["傢俬", "傢私", "家俬", "家具", "furniture"]
    .map((term) => `name.ilike.%${term}%`)
    .join(",");
  const { data: sections, error } = await pmsAdmin
    .from("quotation_sections")
    .select("id,quotation_id,name")
    .or(orFilter)
    .limit(1000);
  if (error) throw error;
  const furniture = (sections || []).filter(
    (section) => isFurnitureSectionName(section.name) && section.id && section.quotation_id,
  );
  if (!furniture.length) return [];
  const withItems = new Set<string>();
  const sectionIds = furniture.map((section) => section.id as string);
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data: items, error: itemError } = await pmsAdmin
      .from("quotation_section_items")
      .select("section_id")
      .in("section_id", sectionIds)
      .range(from, from + pageSize - 1);
    if (itemError) throw itemError;
    for (const item of items || []) {
      if (item.section_id) withItems.add(item.section_id);
    }
    if (!items || items.length < pageSize) break;
  }
  return [
    ...new Set(
      furniture
        .filter((section) => withItems.has(section.id as string))
        .map((section) => section.quotation_id as string),
    ),
  ];
}

/**
 * PMS `Recover Pitching` keeps `enquiry_date` and writes the recovery time to
 * `modified_date`. Once the original 45-day window has expired, restart the
 * countdown from `modified_date`.
 */
function pitchingCountdownStart(
  enquiryDate: string | null,
  modifiedDate: string | null,
  stage: string | null,
): string | null {
  if (!enquiryDate) return null;
  if (!modifiedDate) return enquiryDate;
  if (isWonStage(stage) || isClosedStage(stage)) return enquiryDate;
  const start = new Date(enquiryDate).getTime();
  const modified = new Date(modifiedDate).getTime();
  if (Number.isNaN(start) || Number.isNaN(modified)) return enquiryDate;
  return modified > start + ENQUIRY_SLA_DAYS * DAY_MS
    ? modifiedDate
    : enquiryDate;
}

function remainingDaysFromEnquiry(
  enquiryDate: string | null,
  modifiedDate: string | null = null,
  stage: string | null = null,
): number | null {
  const startedAt = pitchingCountdownStart(enquiryDate, modifiedDate, stage);
  if (!startedAt) return null;
  const start = new Date(startedAt);
  if (Number.isNaN(start.getTime())) return null;
  const deadline = start.getTime() + ENQUIRY_SLA_DAYS * DAY_MS;
  return Math.ceil((deadline - Date.now()) / DAY_MS);
}

async function initializeQuoteEmailFooters(
  pmsAdmin: ReturnType<typeof createClient>,
  furnitureUrl: string,
) {
  const { data: teams, error: teamError } = await pmsAdmin.from("team_types")
    .select("id")
    .eq("is_bwf", true);
  if (teamError) throw teamError;
  const teamIds = (teams ?? []).map((team) => team.id);
  if (!teamIds.length) return jsonResponse({ active_pm_ids: [] });

  const { data: staff, error } = await pmsAdmin.from("staff")
    .select("id,name,work_phone")
    .eq("position", "PM")
    .eq("status", "Active")
    .in("n_team_type_id", teamIds);
  if (error) throw error;

  const rows = (staff ?? []).flatMap((pm) => {
    const name = String(pm.name ?? "").trim();
    if (!name || !pm.id) return [];
    const closing = defaultQuoteEmailClosing();
    return [{
      pms_staff_id: pm.id,
      pm_name: name,
      sender_name: name,
      phone: defaultQuoteEmailPhone(name, String(pm.work_phone ?? "")),
      body_zh_hant: closing,
      body_zh_hans: closing,
      body_en: closing,
    }];
  });
  if (rows.length) {
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceKey) throw new Error("Furniture service role is not configured");
    const admin = createClient(furnitureUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: insertError } = await admin.from("bwf_quote_email_footer")
      .upsert(rows, { onConflict: "pms_staff_id", ignoreDuplicates: true });
    if (insertError) throw insertError;
  }
  return jsonResponse({ active_pm_ids: rows.map((row) => row.pms_staff_id) });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders, status: 200 });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const pmsServiceKey = pmsServiceRoleKey();

  const furnitureUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const furnitureAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

  if (!furnitureUrl || !furnitureAnonKey) {
    return jsonResponse({ error: "Furniture Supabase not configured" }, 500);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const furnitureClient = createClient(furnitureUrl, furnitureAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await furnitureClient.auth.getUser();
  if (userError || !userData.user?.id) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let body: {
    action?: string;
    pitching_id?: string;
    quotation_id?: string;
    quote_uuid?: string;
    locale?: string;
    texts?: unknown;
    customer_id?: string;
    search?: string;
    main_pm_id?: string;
    limit?: number;
    offset?: number;
    ids?: string[];
    /** Exact pitching_code matches (e.g. BWF-OB26-113). */
    codes?: string[];
  } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const search = (body.search || "").trim();
  const idList = Array.isArray(body.ids)
    ? [...new Set(body.ids.map((id) => String(id || "").trim()).filter(Boolean))]
    : [];
  const codeList = Array.isArray(body.codes)
    ? [
        ...new Set(
          body.codes.map((code) => String(code || "").trim()).filter(Boolean),
        ),
      ]
    : [];
  const limit = Math.min(
    Math.max(
      Number(body.limit) ||
        (idList.length > 0 || codeList.length > 0
          ? Math.max(idList.length, codeList.length)
          : DEFAULT_LIMIT),
      1,
    ),
    MAX_LIMIT,
  );
  const offset = Math.min(
    Math.max(Math.floor(Number(body.offset) || 0), 0),
    100_000,
  );

  try {
    const isEmailAction = body.action === "quote_email_footers" ||
      body.action === "quote_email_footer" || body.action === "translate_quote_email" ||
      body.action === "draft_quote_email";
    if (isEmailAction) {
      const { data: allowed, error: roleError } = await furnitureClient.rpc("bwf_has_role", {
        p_roles: ["admin", "pm", "uploader"],
      });
      if (roleError || allowed !== true) return jsonResponse({ error: "沒有電郵設定權限" }, 403);
    }
    if (body.action === "translate_quote_email") {
      const translations = await translateQuoteEmail(
        body.texts, body.locale, Deno.env.get("GOOGLE_TRANSLATION_API_KEY")?.trim() ?? "",
      );
      return jsonResponse({ translations });
    }
    if (body.action === "draft_quote_email") {
      if (!body.quote_uuid || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.quote_uuid)) {
        return jsonResponse({ error: "無效的報價識別碼" }, 400);
      }
      const [{ data: quote, error: quoteError }, { data: itemRows, error: itemError }] = await Promise.all([
        furnitureClient
          .from("bwf_quote")
          .select("client_name:project_data->clientInfo->>name, form_client_name:project_data->formData->>clientName, client_industry:project_data->formData->clientIndustry")
          .eq("id", body.quote_uuid)
          .maybeSingle(),
        furnitureClient
          .from("bwf_quote_item")
          .select("name,quantity,unit,material,color,remarks,dimension_l_mm,dimension_w_mm,dimension_h_mm,dimension_mode,category,is_section_title,is_custom_term,hide_in_pdf")
          .eq("quote_uuid", body.quote_uuid)
          .order("sort_order", { ascending: true }),
      ]);
      if (quoteError) throw quoteError;
      if (itemError) throw itemError;
      const visibleItems = (itemRows ?? [])
        .filter((row) => !row.is_section_title && !row.is_custom_term && !row.hide_in_pdf && String(row.name ?? "").trim() !== "")
        .map((row) => ({
          name: String(row.name ?? "").trim(),
          quantity: row.quantity,
          unit: row.unit,
          material: row.material,
          color: row.color,
          remarks: row.remarks,
          dimensionLMm: row.dimension_l_mm,
          dimensionWMm: row.dimension_w_mm,
          dimensionHMm: row.dimension_h_mm,
          dimensionMode: row.dimension_mode,
          category: row.category,
        }));
      const drafted = await draftQuoteEmailWithAi({
        items: visibleItems,
        clientName: String(quote?.client_name ?? quote?.form_client_name ?? "").trim() || null,
        clientIndustry: Array.isArray(quote?.client_industry) ? quote.client_industry.map(String) : null,
        locale: body.locale,
      });
      return jsonResponse(drafted);
    }

    if (!pmsServiceKey) return jsonResponse({ error: pmsKeyMissingError() }, 500);
    const pmsAdmin = createClient(pmsProjectUrl(), pmsServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (isEmailAction) {
      if (body.action === "quote_email_footers") return await initializeQuoteEmailFooters(pmsAdmin, furnitureUrl);
      if (!body.quote_uuid || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.quote_uuid)) {
        return jsonResponse({ error: "無效的報價識別碼" }, 400);
      }
      const resolved = await resolveQuoteEmailFooter(furnitureClient, body.quote_uuid, pmsAdmin);
      return jsonResponse({ footer: resolved.footer, senderName: resolved.senderName });
    }

    if (body.action?.startsWith("package_")) {
      const { data: allowed, error: roleError } = await furnitureClient.rpc("bwf_has_role", { p_roles: ["pm", "admin", "uploader"] });
      if (roleError || allowed !== true) return jsonResponse({ error: "沒有套餐計價權限" }, 403);
      // QMS data is read with a service client: resolve the caller to an approved,
      // active PMS staff identity before returning any quotation data.
      const { data: members, error: memberError } = await pmsAdmin.from("users").select("member_id,approval_status").eq("auth_user_id", userData.user.id);
      if (memberError) throw memberError;
      if (members?.length !== 1 || String(members[0].approval_status || "").trim().toLowerCase() !== "approved" || !members[0].member_id) return jsonResponse({ error: "未能連結已批准的 PMS 職員帳號，請使用 PMS 登入。" }, 403);
      const { data: staff, error: staffError } = await pmsAdmin.from("staff").select("role,status").eq("id", members[0].member_id).maybeSingle();
      if (staffError) throw staffError;
      if (!staff || String(staff.status || "").trim().toLowerCase() !== "active" || !["super admin", "admin", "senior user", "user"].includes(String(staff.role || "").trim().toLowerCase())) return jsonResponse({ error: "PMS 職員帳號沒有查看報價的權限。" }, 403);
      if (body.action === "package_pitchings") {
        const furnitureQuoteIds = await quotationIdsWithFurnitureItems(pmsAdmin);
        if (!furnitureQuoteIds.length) return jsonResponse({ pitchings: [] });
        const { data: linked, error: linkError } = await pmsAdmin.from("qms_active_quotations").select("pitching_id").in("id", furnitureQuoteIds);
        if (linkError) throw linkError;
        const pitchingIds = [...new Set((linked || []).map((row) => row.pitching_id).filter(Boolean))];
        if (!pitchingIds.length) return jsonResponse({ pitchings: [] });
        const term = (body.search || "").trim().replace(/[,()]/g, " ").slice(0, 80);
        let q = pmsAdmin.from("bwa_pitchings").select("id,pitching_code,real_customer_display_name,real_building_name").in("id", pitchingIds).order("modified_date", { ascending: false, nullsFirst: false }).limit(50);
        if (term) { const pattern = `%${escapeIlike(term)}%`; q = q.or(["pitching_code", "real_customer_display_name", "real_building_name"].map(c => `${c}.ilike.${pattern}`).join(",")); }
        const { data, error } = await q;
        if (error) throw error;
        return jsonResponse({ pitchings: data });
      }
      if (body.action === "package_quotes" && body.pitching_id) {
        const { data, error } = await pmsAdmin.from("qms_active_quotations").select("id,quotation_no,name,status,modified_date,version_number").eq("pitching_id", body.pitching_id).order("modified_date", { ascending: false, nullsFirst: false }).limit(100);
        if (error) throw error;
        const furnitureQuoteIds = new Set(await quotationIdsWithFurnitureItems(pmsAdmin));
        return jsonResponse({ quotes: (data || []).filter((row) => furnitureQuoteIds.has(row.id)) });
      }
      if (body.action === "package_items" && body.pitching_id && body.quotation_id) {
        const { data: quote, error: quoteError } = await pmsAdmin.from("qms_active_quotations").select("id").eq("id", body.quotation_id).eq("pitching_id", body.pitching_id).maybeSingle();
        if (quoteError) throw quoteError;
        if (!quote) return jsonResponse({ error: "報價與所選項目不符" }, 404);
        const { data: sections, error: sectionError } = await pmsAdmin.from("quotation_sections").select("id,name").eq("quotation_id", body.quotation_id).order("order");
        if (sectionError) throw sectionError;
        const furniture = (sections || []).filter((section) => isFurnitureSectionName(section.name));
        if (!furniture.length) return jsonResponse({ sections: [], items: [] });
        const { data: items, error: itemError } = await pmsAdmin.from("quotation_section_items").select("id,section_id,item,description,quantity,unit,order_number").eq("quote_id", body.quotation_id).in("section_id", furniture.map(s => s.id)).order("order_number");
        if (itemError) throw itemError;
        return jsonResponse({ sections: furniture, items: items || [] });
      }
      return jsonResponse({ error: "無效的套餐計價查詢" }, 400);
    }

    if (body.action === "presentation_clients" || body.action === "presentation_projects") {
      const { data: allowed, error: roleError } = await furnitureClient.rpc("bwf_has_role", {
        p_roles: ["pm", "admin", "uploader"],
      });
      if (roleError || allowed !== true) return jsonResponse({ error: "沒有搜尋 PMS 客戶及專案的權限" }, 403);
      return jsonResponse(await fetchPresentationLookup(pmsAdmin, body));
    }

    if (body.action === "pitching_pm_options") {
      const { data, error } = await pmsAdmin
        .from("staff")
        .select("id, name, status, team:team_types!fk_staff_n_team_type_id(is_bwf)")
        .eq("position", "PM")
        .order("name")
        .order("id");
      if (error) throw new Error(`Pitching PM options failed: ${error.message}`);
      return jsonResponse({
        // Historical BWF quotes may still reference a PM marked inactive in PMS.
        options: (data ?? [])
          .filter(({ status, team }) => status === "Active" || team?.is_bwf === true)
          .map(({ id, name }) => ({ id, name })),
      });
    }

    let query = pmsAdmin
      .from("bwf_pitchings")
      .select(
        "id, pitching_code, pitching_name, customer_id, real_customer_display_name, real_customer_name, main_pm_id, main_designer_id, pitching_stages, estimated_income, estimated_expense, enquiry_date, modified_date, n_customer_type_id, n_bwf_service_types_id, asana_link",
      )
      .order("enquiry_date", { ascending: false, nullsFirst: false })
      .order("id", { ascending: true });

    if (body.main_pm_id) {
      query = query.eq("main_pm_id", body.main_pm_id);
    }

    if (idList.length > 0) {
      query = query.in("id", idList.slice(0, MAX_LIMIT));
    } else if (codeList.length > 0) {
      query = query.in("pitching_code", codeList.slice(0, MAX_LIMIT));
    } else if (search) {
      const pattern = `%${escapeIlike(search)}%`;
      query = query.or(
        [
          `pitching_code.ilike.${pattern}`,
          `pitching_name.ilike.${pattern}`,
          `real_customer_display_name.ilike.${pattern}`,
          `real_customer_name.ilike.${pattern}`,
        ].join(","),
      );
    }

    const queryLimit = Math.min(
      Math.max(limit, idList.length || codeList.length || 1),
      MAX_LIMIT,
    );
    if (idList.length === 0 && codeList.length === 0 && body.offset != null) {
      query = query.range(offset, offset + queryLimit - 1);
    } else {
      query = query.limit(queryLimit);
    }

    const { data: rows, error } = await query;
    if (error) {
      throw new Error(`Pitchings list failed: ${error.message}`);
    }

    const pitchings = rows || [];

    const staffIds = [
      ...new Set(
        pitchings
          .flatMap((r) => [
            r.main_pm_id as string | null,
            r.main_designer_id as string | null,
          ])
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const customerTypeIds = [
      ...new Set(
        pitchings
          .map((r) => r.n_customer_type_id as string | null)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const serviceTypeIds = [
      ...new Set(
        pitchings
          .map((r) => r.n_bwf_service_types_id as string | null)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const staffNameById = new Map<string, string>();
    const pmFilterKeyByStaffId = new Map<string, string>();
    // OTC staff.work_phone is mirrored onto PMS staff.work_phone (the work mobile).
    // private_phone stays off this response.
    const staffWorkPhoneById = new Map<string, string>();
    if (staffIds.length > 0) {
      const staffColumns = "id, name, work_phone, position, status";
      const staffResult = await pmsAdmin.from("staff")
        .select(`${staffColumns}, otc_staff_id`).in("id", staffIds);
      const { data: staffRows, error: staffError } = isMissingOtcStaffColumn(staffResult.error?.message)
        ? await pmsAdmin.from("staff").select(staffColumns).in("id", staffIds)
        : staffResult;
      if (staffError) {
        console.warn("[fetch-pms-pitchings] staff lookup:", staffError.message);
      } else {
        for (const s of staffRows || []) {
          const name = String(s.name || "").trim();
          const phone = String(s.work_phone || "").trim();
          if (s.id && name) staffNameById.set(s.id as string, name);
          if (s.id && phone) staffWorkPhoneById.set(s.id as string, phone);
          const filterKey = reportProjectManagerFilterKey(s);
          if (s.id && filterKey) pmFilterKeyByStaffId.set(s.id as string, filterKey);
        }
      }
    }

    const customerTypeById = new Map<string, string>();
    if (customerTypeIds.length > 0) {
      const { data: typeRows, error: typeError } = await pmsAdmin
        .from("client_types")
        .select("id, display, code")
        .in("id", customerTypeIds);
      if (typeError) {
        console.warn("[fetch-pms-pitchings] client_types:", typeError.message);
      } else {
        for (const t of typeRows || []) {
          const display =
            String(t.display || "").trim() ||
            String(t.code || "").trim();
          if (t.id && display) customerTypeById.set(t.id as string, display);
        }
      }
    }

    const serviceTypeById = new Map<string, string>();
    if (serviceTypeIds.length > 0) {
      const { data: svcRows, error: svcError } = await pmsAdmin
        .from("nos_service_type_2")
        .select("id, display, code")
        .in("id", serviceTypeIds);
      if (svcError) {
        console.warn("[fetch-pms-pitchings] service types:", svcError.message);
      } else {
        for (const t of svcRows || []) {
          const display =
            String(t.display || "").trim() ||
            String(t.code || "").trim();
          if (t.id && display) serviceTypeById.set(t.id as string, display);
        }
      }
    }

    // 客戶產業：PMS customer_tags ∩ industry collection (same as quote form prefill)
    const industryDisplayById = new Map<string, string>();
    {
      const { data: industryRows, error: industryError } = await pmsAdmin
        .from("nos_customer_tags")
        .select("id, display")
        .eq("collection_id", INDUSTRY_COLLECTION_ID);
      if (industryError) {
        console.warn(
          "[fetch-pms-pitchings] industry tags:",
          industryError.message,
        );
      } else {
        for (const t of industryRows || []) {
          const display = String(t.display || "").trim();
          if (t.id && display) industryDisplayById.set(t.id as string, display);
        }
      }
    }

    const customerIds = [
      ...new Set(
        pitchings
          .map((r) => r.customer_id as string | null)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const industriesByCustomerId = new Map<string, string[]>();
    if (customerIds.length > 0 && industryDisplayById.size > 0) {
      const { data: tagRows, error: tagError } = await pmsAdmin
        .from("customer_tags")
        .select("customer_uuid, tag_uuid")
        .in("customer_uuid", customerIds);
      if (tagError) {
        console.warn("[fetch-pms-pitchings] customer_tags:", tagError.message);
      } else {
        for (const row of tagRows || []) {
          const customerUuid = row.customer_uuid as string | null;
          const tagUuid = row.tag_uuid as string | null;
          if (!customerUuid || !tagUuid) continue;
          const display = industryDisplayById.get(tagUuid);
          if (!display) continue;
          const list = industriesByCustomerId.get(customerUuid) || [];
          if (!list.includes(display)) list.push(display);
          industriesByCustomerId.set(customerUuid, list);
        }
      }
    }

    const items = pitchings.map((r) => {
      const customerName =
        String(r.real_customer_display_name || "").trim() ||
        String(r.real_customer_name || "").trim() ||
        null;
      const pmId = (r.main_pm_id as string | null) || null;
      const designerId = (r.main_designer_id as string | null) || null;
      const customerTypeId = (r.n_customer_type_id as string | null) || null;
      const serviceTypeId = (r.n_bwf_service_types_id as string | null) || null;
      const enquiryDate = (r.enquiry_date as string | null) || null;
      const modifiedDate = (r.modified_date as string | null) || null;
      const pitchingStage = (r.pitching_stages as string | null) || null;
      const income = r.estimated_income ?? null;
      const expense = r.estimated_expense ?? null;
      let estimatedGp: number | null = null;
      if (
        income != null &&
        expense != null &&
        Number.isFinite(Number(income)) &&
        Number.isFinite(Number(expense))
      ) {
        estimatedGp = Number(income) - Number(expense);
      }

      return {
        id: r.id as string,
        pitching_code: (r.pitching_code as string | null) || null,
        pitching_name: (r.pitching_name as string | null) || null,
        customer_id: (r.customer_id as string | null) || null,
        customer_name: customerName,
        main_pm_id: pmId,
        main_pm_name: pmId ? staffNameById.get(pmId) || null : null,
        main_pm_otc_id: pmId ? pmFilterKeyByStaffId.get(pmId) ?? null : null,
        main_pm_phone: pmId ? staffWorkPhoneById.get(pmId) || null : null,
        main_designer_id: designerId,
        main_designer_name: designerId
          ? staffNameById.get(designerId) || null
          : null,
        pitching_stages: pitchingStage,
        estimated_income: income,
        estimated_expense: expense,
        estimated_gross_profit: estimatedGp,
        enquiry_date: enquiryDate,
        modified_date: modifiedDate,
        remaining_days: remainingDaysFromEnquiry(
          enquiryDate,
          modifiedDate,
          pitchingStage,
        ),
        customer_type: customerTypeId
          ? customerTypeById.get(customerTypeId) || null
          : null,
        client_industry: (() => {
          const cid = (r.customer_id as string | null) || null;
          if (!cid) return null;
          const labels = industriesByCustomerId.get(cid) || [];
          return labels.length > 0 ? labels.join("、") : null;
        })(),
        service_type: serviceTypeId
          ? serviceTypeById.get(serviceTypeId) || null
          : null,
        // Same column as bwa_pitchings.asana_link; this list is BWF pitchings.
        asana_link: (r.asana_link as string | null)?.trim() || null,
      };
    });

    return jsonResponse({
      items,
      count: items.length,
      offset: idList.length > 0 || codeList.length > 0 ? 0 : offset,
    });
  } catch (err) {
    console.error("[fetch-pms-pitchings]", err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Lookup failed" },
      500,
    );
  }
});
