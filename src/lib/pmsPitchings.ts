import { supabase } from '@/lib/supabase';

export interface PmsPitchingListItem {
  id: string;
  pitching_code: string | null;
  pitching_name: string | null;
  customer_id: string | null;
  customer_name: string | null;
  main_pm_id: string | null;
  main_pm_name: string | null;
  main_pm_otc_id?: string | null;
  /** OTC work mobile, via PMS staff.work_phone. */
  main_pm_phone?: string | null;
  main_designer_id?: string | null;
  main_designer_name?: string | null;
  pitching_stages: string | null;
  estimated_income: number | string | null;
  estimated_expense?: number | string | null;
  estimated_gross_profit?: number | string | null;
  enquiry_date: string | null;
  /** PMS `modified_date`; Recover Pitching writes the recovery time here. */
  modified_date?: string | null;
  remaining_days?: number | null;
  customer_type?: string | null;
  /** PMS customer industry tags (客戶產業), joined with 、 */
  client_industry?: string | null;
  service_type?: string | null;
  /** PMS `bwf_pitchings.asana_link` (same field as `bwa_pitchings.asana_link`). */
  asana_link?: string | null;
}

const EDGE_MAX = 150;
const PITCHINGS_EDGE = 'supabase-functions-fetch-pms-pitchings';
/** Match EDGE_MAX so a full page arrives per hop; parallel waves bound CN/VPN latency. */
const FETCH_CHUNK = 150;
/** Max in-flight edge calls when chunking ids/codes (CN/VPN friendly). */
const FETCH_CONCURRENCY = 4;
const DEFAULT_SEARCH_LIMIT = 40;
const CACHE_TTL_MS = 5 * 60 * 1000;

type PitchingCacheEntry = { at: number; items: PmsPitchingListItem[] };

const listCache = new Map<string, PitchingCacheEntry>();
const itemById = new Map<string, { at: number; item: PmsPitchingListItem }>();
const itemByCode = new Map<string, { at: number; item: PmsPitchingListItem }>();

function isFresh(at: number): boolean {
  return Date.now() - at < CACHE_TTL_MS;
}

/** Drop every cached pitching read (manual refresh). */
export function invalidatePmsPitchingsCache(): void {
  listCache.clear();
  itemById.clear();
  itemByCode.clear();
}

function rememberPitchings(items: PmsPitchingListItem[]): void {
  const now = Date.now();
  for (const item of items) {
    itemById.set(item.id, { at: now, item });
    const code = item.pitching_code?.trim();
    if (code) itemByCode.set(code, { at: now, item });
  }
}

function splitCachedIds(ids: string[]): {
  hits: PmsPitchingListItem[];
  missing: string[];
} {
  const hits: PmsPitchingListItem[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const hit = itemById.get(id);
    if (hit && isFresh(hit.at)) hits.push(hit.item);
    else missing.push(id);
  }
  return { hits, missing };
}

function splitCachedCodes(codes: string[]): {
  hits: PmsPitchingListItem[];
  missing: string[];
} {
  const hits: PmsPitchingListItem[] = [];
  const missing: string[] = [];
  for (const code of codes) {
    const hit = itemByCode.get(code);
    if (hit && isFresh(hit.at)) hits.push(hit.item);
    else missing.push(code);
  }
  return { hits, missing };
}

function listCacheKey(options: {
  search: string;
  mainPmId: string;
  limit: number;
  offset: number;
  ids: string[];
  codes: string[];
}): string {
  return JSON.stringify({
    search: options.search,
    mainPmId: options.mainPmId,
    limit: options.limit,
    offset: options.offset,
    ids: [...options.ids].sort(),
    codes: [...options.codes].sort(),
  });
}

/** Fetch chunks with bounded concurrency — sequential hops made the 報價單複製 picker crawl. */
async function fetchChunksParallel(
  chunks: string[][],
  kind: 'ids' | 'codes',
): Promise<PmsPitchingListItem[]> {
  const parts: PmsPitchingListItem[] = [];
  for (let i = 0; i < chunks.length; i += FETCH_CONCURRENCY) {
    const wave = chunks.slice(i, i + FETCH_CONCURRENCY);
    const results = await Promise.all(
      wave.map((chunk) =>
        fetchPmsPitchings(
          kind === 'ids'
            ? { ids: chunk, limit: chunk.length }
            : { codes: chunk, limit: chunk.length },
        ),
      ),
    );
    for (const rows of results) parts.push(...rows);
  }
  return parts;
}

function chunkList<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function mapPitchingRows(items: unknown[]): PmsPitchingListItem[] {
  return items
    .map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id || ''),
        pitching_code: r.pitching_code ? String(r.pitching_code) : null,
        pitching_name: r.pitching_name ? String(r.pitching_name) : null,
        customer_id: r.customer_id ? String(r.customer_id) : null,
        customer_name: r.customer_name ? String(r.customer_name) : null,
        main_pm_id: r.main_pm_id ? String(r.main_pm_id) : null,
        main_pm_name: r.main_pm_name ? String(r.main_pm_name) : null,
        main_pm_otc_id: r.main_pm_otc_id ? String(r.main_pm_otc_id) : null,
        main_pm_phone: r.main_pm_phone ? String(r.main_pm_phone) : null,
        main_designer_id: r.main_designer_id
          ? String(r.main_designer_id)
          : null,
        main_designer_name: r.main_designer_name
          ? String(r.main_designer_name)
          : null,
        pitching_stages: r.pitching_stages
          ? String(r.pitching_stages)
          : null,
        estimated_income: (r.estimated_income as number | string | null) ?? null,
        estimated_expense:
          (r.estimated_expense as number | string | null) ?? null,
        estimated_gross_profit:
          (r.estimated_gross_profit as number | string | null) ?? null,
        enquiry_date: r.enquiry_date ? String(r.enquiry_date) : null,
        modified_date: r.modified_date ? String(r.modified_date) : null,
        remaining_days:
          typeof r.remaining_days === 'number'
            ? r.remaining_days
            : r.remaining_days != null
              ? Number(r.remaining_days)
              : null,
        customer_type: r.customer_type ? String(r.customer_type) : null,
        client_industry: r.client_industry
          ? String(r.client_industry)
          : null,
        service_type: r.service_type ? String(r.service_type) : null,
        asana_link: r.asana_link ? String(r.asana_link).trim() : null,
      } satisfies PmsPitchingListItem;
    })
    .filter((row) => Boolean(row.id));
}

/**
 * Search PMS v3 bwf_pitchings for 快速報價 pitching selection.
 * Pass `ids` and/or `codes` to batch-load related pitchings for 報價單一覽 enrichment.
 */
export async function fetchPmsPitchings(options?: {
  search?: string;
  mainPmId?: string;
  throwOnError?: boolean;
  limit?: number;
  offset?: number;
  ids?: string[];
  /** Exact pitching_code values (e.g. BWF-OB26-113). */
  codes?: string[];
}): Promise<PmsPitchingListItem[]> {
  try {
    const ids = [...new Set((options?.ids || []).map((id) => id.trim()).filter(Boolean))];
    const codes = [
      ...new Set((options?.codes || []).map((code) => code.trim()).filter(Boolean)),
    ];
    const search = options?.search?.trim() || '';
    const mainPmId = ids.length === 0 && codes.length === 0 ? options?.mainPmId ?? '' : '';
    const offset = Math.max(0, Math.floor(options?.offset ?? 0));
    const limit =
      options?.limit ??
      (ids.length > 0 || codes.length > 0
        ? Math.max(ids.length, codes.length)
        : DEFAULT_SEARCH_LIMIT);

    if (ids.length > 0 && codes.length === 0) {
      const { hits, missing } = splitCachedIds(ids);
      if (missing.length === 0) return hits;
      if (hits.length > 0) {
        const fetched = await fetchPmsPitchings({ ids: missing, limit: missing.length });
        return [...hits, ...fetched];
      }
    }
    if (codes.length > 0 && ids.length === 0) {
      const { hits, missing } = splitCachedCodes(codes);
      if (missing.length === 0) return hits;
      if (hits.length > 0) {
        const fetched = await fetchPmsPitchings({
          codes: missing,
          limit: missing.length,
        });
        return [...hits, ...fetched];
      }
    }

    const key = listCacheKey({ search, mainPmId, limit, offset, ids, codes });
    const cachedList = listCache.get(key);
    if (cachedList && isFresh(cachedList.at)) return cachedList.items;

    // ids + codes: edge accepts one filter mode at a time — run both in parallel and merge.
    if (ids.length > 0 && codes.length > 0) {
      const [byId, byCode] = await Promise.all([
        fetchPmsPitchings({ ids, limit: ids.length }),
        fetchPmsPitchings({ codes, limit: codes.length }),
      ]);
      const map = new Map<string, PmsPitchingListItem>();
      for (const row of [...byId, ...byCode]) map.set(row.id, row);
      const merged = [...map.values()];
      listCache.set(key, { at: Date.now(), items: merged });
      rememberPitchings(merged);
      return merged;
    }

    if (ids.length > FETCH_CHUNK) {
      const merged = await fetchChunksParallel(chunkList(ids, FETCH_CHUNK), 'ids');
      listCache.set(key, { at: Date.now(), items: merged });
      rememberPitchings(merged);
      return merged;
    }

    if (codes.length > FETCH_CHUNK) {
      const merged = await fetchChunksParallel(chunkList(codes, FETCH_CHUNK), 'codes');
      listCache.set(key, { at: Date.now(), items: merged });
      rememberPitchings(merged);
      return merged;
    }

    const { data, error } = await supabase.functions.invoke(
      PITCHINGS_EDGE,
      {
        body: {
          search,
          ...(mainPmId ? { main_pm_id: mainPmId } : {}),
          limit: Math.min(limit, EDGE_MAX),
          ...(ids.length === 0 && codes.length === 0 && offset > 0 ? { offset } : {}),
          ...(ids.length > 0 ? { ids } : {}),
          ...(codes.length > 0 ? { codes } : {}),
        },
      },
    );

    if (error) throw error;
    if (data?.error) throw new Error(data.error);

    // Older deployed aliases ignore offset. Fall back to a bounded cumulative
    // request so the picker can still page while the active Edge slug updates.
    if (offset > 0 && Number(data?.offset) !== offset) {
      const cumulative = await fetchPmsPitchings({
        search,
        mainPmId,
        throwOnError: options?.throwOnError,
        limit: Math.min(offset + limit, EDGE_MAX),
        offset: 0,
      });
      const page = cumulative.slice(offset, offset + limit);
      listCache.set(key, { at: Date.now(), items: page });
      return page;
    }

    const items = mapPitchingRows(Array.isArray(data?.items) ? data.items : []);
    listCache.set(key, { at: Date.now(), items });
    rememberPitchings(items);
    return items;
  } catch (err) {
    console.warn('[fetchPmsPitchings] invoke failed:', err);
    if (options?.throwOnError) throw err;
    return [];
  }
}

export async function fetchPitchingPmOptions(): Promise<{ id: string; name: string }[]> {
  const { data, error } = await supabase.functions.invoke<{
    options: { id: string; name: string | null }[];
  }>(PITCHINGS_EDGE, {
    body: { action: 'pitching_pm_options' },
  });
  if (error) throw error;
  if (!Array.isArray(data?.options)) throw new Error('Missing pitching PM options');
  return data.options.map(({ id, name }) => ({ id, name: name?.trim() || id }));
}

/** Pitchings whose code, name, or customer matches a quote-list search. */
const QUOTE_SEARCH_PITCHING_PAGE = 150;
const QUOTE_SEARCH_PITCHING_MAX = 450;

export async function fetchPitchingIdsForQuoteSearch(search: string): Promise<string[]> {
  const term = search.trim();
  if (!term) return [];
  const ids: string[] = [];
  for (let offset = 0; offset < QUOTE_SEARCH_PITCHING_MAX; offset += QUOTE_SEARCH_PITCHING_PAGE) {
    const items = await fetchPmsPitchings({
      search: term,
      limit: QUOTE_SEARCH_PITCHING_PAGE,
      offset,
    });
    for (const item of items) {
      if (item.id) ids.push(item.id);
    }
    if (items.length < QUOTE_SEARCH_PITCHING_PAGE) break;
  }
  return [...new Set(ids)];
}

/** Attach live PMS pitching by bwf_pitching_id, else by quote_id === pitching_code. */
export function attachPitchingsToQuoteRows<
  T extends { bwf_pitching_id?: string | null; quote_id: string },
>(
  rows: T[],
  pitchings: PmsPitchingListItem[],
): Array<T & { pitching: PmsPitchingListItem | null }> {
  const byId = new Map(pitchings.map((p) => [p.id, p]));
  const byCode = new Map<string, PmsPitchingListItem>();
  for (const p of pitchings) {
    const code = p.pitching_code?.trim();
    if (code && !byCode.has(code)) byCode.set(code, p);
  }
  return rows.map((row) => {
    const pitching =
      (row.bwf_pitching_id ? byId.get(row.bwf_pitching_id) : undefined) ||
      byCode.get((row.quote_id || '').trim()) ||
      null;
    return { ...row, pitching };
  });
}

/**
 * Resolve the live PMS pitchings for quote rows.
 * Split out of {@link loadPitchingsForQuoteRows} so a list can fetch the
 * pitchings once and attach the same result to sibling versions, instead of
 * paying a second round trip for the enriched rows.
 */
export async function fetchPitchingsForQuoteRows<
  T extends { bwf_pitching_id?: string | null; quote_id: string },
>(rows: T[]): Promise<PmsPitchingListItem[]> {
  if (rows.length === 0) return [];
  const ids = [
    ...new Set(
      rows
        .map((row) => row.bwf_pitching_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const codes = [
    ...new Set(
      rows
        .filter((row) => !row.bwf_pitching_id)
        .map((row) => (row.quote_id || '').trim())
        .filter(Boolean),
    ),
  ];
  if (ids.length === 0 && codes.length === 0) return [];
  return fetchPmsPitchings({
    ...(ids.length > 0 ? { ids } : {}),
    ...(codes.length > 0 ? { codes } : {}),
    limit: Math.max(ids.length, codes.length, 1),
  });
}

/** Load + attach live PMS pitchings for quote list rows. */
export async function loadPitchingsForQuoteRows<
  T extends { bwf_pitching_id?: string | null; quote_id: string },
>(rows: T[]): Promise<Array<T & { pitching: PmsPitchingListItem | null }>> {
  if (rows.length === 0) return [];
  const pitchings = await fetchPitchingsForQuoteRows(rows);
  return attachPitchingsToQuoteRows(rows, pitchings);
}

export function formatPmsPitchingLabel(item: PmsPitchingListItem): string {
  const code = item.pitching_code?.trim() || '未命名 Pitching';
  const customer = item.customer_name?.trim();
  return customer ? `${code} · ${customer}` : code;
}

export function pitchingDisplayTitle(item: PmsPitchingListItem): string {
  return (
    item.pitching_name?.trim() ||
    item.customer_name?.trim() ||
    item.pitching_code?.trim() ||
    '未命名 Pitching'
  );
}

/** Only allow http(s) Asana / project links — reject javascript: and relative junk. */
export function safeAsanaHref(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.href;
  } catch {
    return null;
  }
}
