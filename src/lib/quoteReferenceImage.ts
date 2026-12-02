/**
 * Visual search for 報價參考分析.
 * Similarity stays separate from matchQuoteReferences: a picture ranks by cosine,
 * and the existing category score is only used as a hard intersection.
 * MIN_VISUAL_SIMILARITY is a temporary floor until the offline eval is labelled.
 */
import {
  industryKey,
  matchQuoteReferences,
  QUOTE_AMOUNT_BANDS,
  valueInBand,
  type QuoteReferenceCandidate,
  type QuoteReferenceMatch,
  type QuoteReferenceQuery,
  type QuoteReferenceTag,
} from './quoteReferenceMatch.ts';

export const MIN_VISUAL_SIMILARITY = 0.45;
/** Top-1 minus the median of the top 10. A smaller gap means nothing stands out. */
export const VISUAL_FLAT_GAP = 0.03;
const VECTOR_DIM = 1536;
const PREFIXED_SLUG = 'supabase-functions-quote-reference-image';

export interface ImageQuoteMatch {
  itemId: string;
  name: string | null;
  role: 'primary' | 'reference';
  imageUrl: string;
  similarity: number;
}

export interface ImageQuoteHit {
  quoteUuid: string;
  similarity: number;
  matches: ImageQuoteMatch[];
}

export interface QuoteReferenceImageMatch {
  candidate: QuoteReferenceCandidate;
  visualSimilarity: number;
  matchedItems: ImageQuoteMatch[];
  categoryMatch?: {
    complete: number;
    total: number;
    tags: QuoteReferenceTag[];
  };
}

export type QuoteReferenceResult =
  | ({ kind: 'category' } & QuoteReferenceMatch)
  | ({ kind: 'image'; lowSimilarity: boolean } & QuoteReferenceImageMatch);

export interface QuoteImageSearchStatus {
  enabled: boolean;
  model: string;
  dim: number;
  total: number;
  ready: number;
  pending: number;
  failed: number;
  canManage: boolean;
}

export interface QuoteImageSearchOutcome {
  model: string;
  queryHash: string;
  queryVector: number[];
  indexed: number;
  pending: number;
  hits: ImageQuoteHit[];
}

const ERROR_COPY: Record<string, string> = {
  image_required: '請選擇圖片',
  image_too_large: '圖片太大，請換一張',
  unsupported_image: '只支援 JPG、PNG、WebP',
  embedding_dimension: '圖片索引版本不符，請重新上傳',
  permission_denied: '沒有權限使用此功能',
  index_empty: '圖片索引正在建立，請稍後再試',
  upstream_timeout: '圖片分析逾時，請再試一次',
  cancelled: '已取消',
};

export function quoteImageErrorMessage(code: string): string {
  return ERROR_COPY[code] ?? '以圖搜尋失敗，請再試一次';
}

export class QuoteImageSearchError extends Error {
  readonly code: string;
  readonly queryVector: number[] | null;
  readonly model: string | null;
  readonly indexed: number | null;
  readonly pending: number | null;

  constructor(
    code: string,
    extra?: {
      queryVector?: number[] | null;
      model?: string | null;
      indexed?: number | null;
      pending?: number | null;
    },
  ) {
    super(quoteImageErrorMessage(code));
    this.name = 'QuoteImageSearchError';
    this.code = code;
    this.queryVector = extra?.queryVector ?? null;
    this.model = extra?.model ?? null;
    this.indexed = extra?.indexed ?? null;
    this.pending = extra?.pending ?? null;
  }
}

export function visualPercent(similarity: number): number {
  if (!Number.isFinite(similarity)) return 0;
  return Math.min(99, Math.max(0, Math.round(similarity * 100)));
}

function medianDescending(values: number[]): number {
  const mid = Math.floor(values.length / 2);
  if (values.length % 2 === 1) return values[mid];
  return (values[mid - 1] + values[mid]) / 2;
}

/** Temporary rule from the design: a weak top hit, or a flat top-10, is low confidence. */
export function isLowVisualConfidence(
  similarities: number[],
  min = MIN_VISUAL_SIMILARITY,
): boolean {
  const scores = similarities.filter((value) => Number.isFinite(value)).sort((a, b) => b - a);
  if (scores.length === 0) return true;
  const top = scores[0];
  if (top < min) return true;
  if (scores.length < 2) return false;
  const sample = scores.slice(0, 10);
  return top - medianDescending(sample) < VISUAL_FLAT_GAP;
}

function bestSimilarity(hit: ImageQuoteHit): number {
  let best = hit.similarity;
  for (const match of hit.matches) {
    if (Number.isFinite(match.similarity) && match.similarity > best) best = match.similarity;
  }
  return best;
}

function dedupeHits(hits: ImageQuoteHit[]): ImageQuoteHit[] {
  const byQuote = new Map<string, ImageQuoteHit>();
  for (const hit of hits) {
    const quoteUuid = hit.quoteUuid.trim();
    if (!quoteUuid || !Number.isFinite(hit.similarity)) continue;
    const matches = hit.matches.filter((match) => match.itemId && Number.isFinite(match.similarity));
    const previous = byQuote.get(quoteUuid);
    if (!previous) {
      byQuote.set(quoteUuid, { quoteUuid, similarity: bestSimilarity({ ...hit, quoteUuid, matches }), matches: [...matches] });
      continue;
    }
    const merged = [...previous.matches];
    for (const match of matches) {
      const index = merged.findIndex((row) => row.itemId === match.itemId);
      if (index < 0) merged.push(match);
      else if (match.similarity > merged[index].similarity) merged[index] = match;
    }
    merged.sort((a, b) => b.similarity - a.similarity || a.itemId.localeCompare(b.itemId));
    const next = { quoteUuid, similarity: Math.max(bestSimilarity(previous), bestSimilarity({ ...hit, matches })), matches: merged.slice(0, 3) };
    byQuote.set(quoteUuid, { ...next, similarity: bestSimilarity(next) });
  }
  return [...byQuote.values()];
}

function industryAllowed(candidate: QuoteReferenceCandidate, query: QuoteReferenceQuery): boolean {
  if (!query.industryHard) return true;
  const wanted = new Set<string>();
  for (const label of query.industries) {
    const key = industryKey(label);
    if (key) wanted.add(key);
  }
  if (wanted.size === 0) return true;
  return candidate.industries.some((label) => wanted.has(industryKey(label)));
}

function createdAt(value: string | null): number {
  if (!value) return 0;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

export function mergeImageHits(
  candidates: QuoteReferenceCandidate[],
  hits: ImageQuoteHit[],
  query: QuoteReferenceQuery,
  opts: { minSimilarity: number; limit?: number },
): QuoteReferenceImageMatch[] {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const excludeId = query.excludeQuoteId?.trim() || '';
  const amountBand = QUOTE_AMOUNT_BANDS.find((band) => band.id === query.amountBandId) ?? null;
  const hasCategory = query.furnitureGroups.some((group) => group.scope.trim());
  const categoryById = hasCategory
    ? new Map(matchQuoteReferences(candidates, query).map((match) => [match.candidate.id, match]))
    : null;

  const rows: QuoteReferenceImageMatch[] = [];
  for (const hit of dedupeHits(hits)) {
    const candidate = byId.get(hit.quoteUuid);
    if (!candidate) continue;
    if (excludeId && candidate.id === excludeId) continue;
    if (candidate.itemCount <= 0) continue;
    if (amountBand && !valueInBand(candidate.totalAmount, amountBand)) continue;
    if (!industryAllowed(candidate, query)) continue;
    const category = categoryById?.get(candidate.id);
    if (categoryById && !category) continue;
    const visualSimilarity = bestSimilarity(hit);
    if (!Number.isFinite(visualSimilarity) || visualSimilarity < opts.minSimilarity) continue;
    rows.push({
      candidate,
      visualSimilarity,
      matchedItems: [...hit.matches].sort((a, b) => b.similarity - a.similarity || a.itemId.localeCompare(b.itemId)).slice(0, 3),
      categoryMatch: category
        ? { complete: category.completeGroups, total: category.totalGroups, tags: category.tags }
        : undefined,
    });
  }

  rows.sort((a, b) => {
    if (b.visualSimilarity !== a.visualSimilarity) return b.visualSimilarity - a.visualSimilarity;
    const time = createdAt(b.candidate.createdAt) - createdAt(a.candidate.createdAt);
    if (time !== 0) return time;
    return a.candidate.id.localeCompare(b.candidate.id);
  });
  return opts.limit != null && opts.limit >= 0 ? rows.slice(0, opts.limit) : rows;
}

export async function hashQuoteImageFile(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function asNumber(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function parseMatch(raw: unknown): ImageQuoteMatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const itemId = String(row.item_id ?? '').trim();
  const imageUrl = String(row.image_url ?? '').trim();
  const similarity = Number(row.similarity);
  const role = row.role === 'reference' ? 'reference' : row.role === 'primary' ? 'primary' : null;
  if (!itemId || !imageUrl || !role || !Number.isFinite(similarity)) return null;
  return {
    itemId,
    name: row.name == null ? null : String(row.name),
    role,
    imageUrl,
    similarity,
  };
}

export function parseImageHits(raw: unknown): ImageQuoteHit[] {
  if (!Array.isArray(raw)) return [];
  const hits: ImageQuoteHit[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const quoteUuid = String(row.quote_uuid ?? '').trim();
    const similarity = Number(row.similarity);
    if (!quoteUuid || !Number.isFinite(similarity)) continue;
    const matches = Array.isArray(row.matches)
      ? row.matches.flatMap((match) => {
        const parsed = parseMatch(match);
        return parsed ? [parsed] : [];
      })
      : [];
    hits.push({ quoteUuid, similarity, matches });
  }
  return hits;
}

function vectorFrom(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length !== VECTOR_DIM) return null;
  const values = raw.map((value) => Number(value));
  return values.every((value) => Number.isFinite(value)) ? values : null;
}

function knownCode(message: string): string {
  if (message === '已取消') return 'cancelled';
  const codes = Object.keys(ERROR_COPY);
  return codes.find((code) => message === code || message.includes(code)) ?? 'search_failed';
}

async function browserIo() {
  const [{ supabase }, { invokeEdgeFunctionDirect }, { fileToJpeg }] = await Promise.all([
    import('./supabase.ts'),
    import('./invokeEdgeFunction.ts'),
    import('./imageSearch.ts'),
  ]);
  return { supabase, invokeEdgeFunctionDirect, fileToJpeg };
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new QuoteImageSearchError('cancelled');
}

export async function searchQuoteReferencesByImage(
  file: File,
  opts?: { signal?: AbortSignal; onPhase?: (phase: 'compressing' | 'embedding') => void },
): Promise<QuoteImageSearchOutcome> {
  throwIfAborted(opts?.signal);
  const queryHash = await hashQuoteImageFile(file);
  opts?.onPhase?.('compressing');
  const { invokeEdgeFunctionDirect, fileToJpeg } = await browserIo();
  throwIfAborted(opts?.signal);
  const image = await fileToJpeg(file);
  throwIfAborted(opts?.signal);
  opts?.onPhase?.('embedding');
  const call = (slug: string) => invokeEdgeFunctionDirect(slug, {
    action: 'search',
    image_base64: image.base64,
    mime_type: image.mime,
  }, { timeoutMs: 30_000, signal: opts?.signal });
  let result = await call(PREFIXED_SLUG);
  if (result.status === 404) result = await call('quote-reference-image');
  throwIfAborted(opts?.signal);
  const payload = (result.data ?? null) as {
    error?: string;
    model?: string;
    query_vector?: unknown;
    indexed?: unknown;
    pending?: unknown;
    quotes?: unknown;
  } | null;
  const queryVector = vectorFrom(payload?.query_vector);
  const model = typeof payload?.model === 'string' ? payload.model : 'gemini-embedding-2@1536';
  const indexed = asNumber(payload?.indexed);
  const pending = asNumber(payload?.pending);
  if (result.error || !payload) {
    const code = knownCode(result.error?.message ?? payload?.error ?? 'search_failed');
    throw new QuoteImageSearchError(code, { queryVector, model, indexed, pending });
  }
  if (!queryVector) throw new QuoteImageSearchError('embedding_dimension', { model, indexed, pending });
  if (indexed <= 0) throw new QuoteImageSearchError('index_empty', { queryVector, model, indexed, pending });
  return { model, queryHash, queryVector, indexed, pending, hits: parseImageHits(payload.quotes) };
}

export async function fetchQuoteImageSearchStatus(): Promise<QuoteImageSearchStatus> {
  const { supabase } = await browserIo();
  const { data, error } = await supabase.rpc('fds_quote_image_search_status');
  if (error) throw new QuoteImageSearchError(knownCode(error.message));
  const row = (data ?? {}) as Record<string, unknown>;
  return {
    enabled: row.enabled === true,
    model: typeof row.model === 'string' ? row.model : 'gemini-embedding-2@1536',
    dim: asNumber(row.dim, VECTOR_DIM),
    total: asNumber(row.total),
    ready: asNumber(row.ready),
    pending: asNumber(row.pending),
    failed: asNumber(row.failed),
    canManage: row.can_manage === true,
  };
}

export async function enqueueMissingQuoteImages(): Promise<number> {
  const { supabase } = await browserIo();
  const { data, error } = await supabase.rpc('fds_quote_image_enqueue_missing');
  if (error) throw new QuoteImageSearchError(knownCode(error.message));
  return asNumber(data);
}

export async function matchByStoredVector(vector: number[]): Promise<ImageQuoteHit[]> {
  if (vector.length !== VECTOR_DIM) throw new QuoteImageSearchError('embedding_dimension');
  const { supabase } = await browserIo();
  const { data, error } = await supabase.rpc('fds_match_quote_reference_images', {
    p_values: vector,
    p_limit: 150,
  });
  if (error) throw new QuoteImageSearchError(knownCode(error.message));
  const payload = (data ?? {}) as { indexed?: unknown; quotes?: unknown };
  if (asNumber(payload.indexed) <= 0) throw new QuoteImageSearchError('index_empty');
  return parseImageHits(payload.quotes);
}
