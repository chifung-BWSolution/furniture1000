import { fetchPmsPitchings } from '@/lib/pmsPitchings';
import {
  type QuoteItemTrait,
  type QuoteReferenceCandidate,
} from '@/lib/quoteReferenceMatch';
import { supabase } from '@/lib/supabase';

interface QuoteReferenceIndexRow {
  id: string;
  quote_id: string;
  version: string | null;
  total_amount: number | string | null;
  created_at: string | null;
  bwf_pitching_id: string | null;
  industries: string[] | null;
  scopes: string[] | null;
  grades: string[] | null;
  work_period: string | null;
  item_count: number | null;
  sized_item_count: number | null;
  size_lt_1200: number | null;
  size_1200_1600: number | null;
  size_1600_2000: number | null;
  size_ge_2000: number | null;
  item_traits: string[] | null;
  total_hkd_cost: number | string | null;
}

function textList(value: string[] | null | undefined): string[] {
  return (value || []).map((item) => item.trim()).filter(Boolean);
}

function tagList(value: string): string[] {
  return value.split('|').map((item) => item.trim()).filter(Boolean);
}

function itemTraits(value: string[] | null | undefined): QuoteItemTrait[] {
  const traits: QuoteItemTrait[] = [];
  for (const raw of value || []) {
    const [category = '', colors = '', materials = ''] = raw.split('\u001f');
    const name = category.trim();
    if (!name) continue;
    traits.push({ category: name, colors: tagList(colors), materials: tagList(materials) });
  }
  return traits;
}

function amount(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function count(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Company on the quote, then the pitching display name. Contact follows when it differs. */
function customerName(company: string, contact: string, pitchingName: string | null): string | null {
  const primary = company || pitchingName?.trim() || '';
  if (primary && contact && contact !== primary) return `${primary} · ${contact}`;
  return primary || contact || null;
}

const CLIENT_NAME_COLUMNS = [
  'id',
  'client_name:project_data->formData->>clientName',
  'contact_name:project_data->formData->>clientContactName',
  'info_name:project_data->clientInfo->>name',
  'info_contact:project_data->clientInfo->>contactName',
].join(',');

async function loadQuoteClientNames(ids: string[]): Promise<Map<string, { company: string; contact: string }>> {
  const names = new Map<string, { company: string; contact: string }>();
  for (let index = 0; index < ids.length; index += 80) {
    const chunk = ids.slice(index, index + 80);
    const { data, error } = await supabase.from('bwf_quote').select(CLIENT_NAME_COLUMNS).in('id', chunk);
    if (error) return names;
    for (const row of (data || []) as unknown as Record<string, unknown>[]) {
      const record = row;
      const id = text(record.id);
      if (!id) continue;
      names.set(id, {
        company: text(record.client_name) || text(record.info_name),
        contact: text(record.contact_name) || text(record.info_contact),
      });
    }
  }
  return names;
}

/**
 * Latest formal quotes with the fields used for matching.
 * Customer type is read from the existing pitching list, in batches of 150.
 */
export async function loadQuoteReferenceCandidates(): Promise<QuoteReferenceCandidate[]> {
  const { data, error } = await supabase.rpc('fds_quote_reference_index');
  if (error) {
    const message = error.message?.trim() || '無法載入過往報價';
    throw new Error(
      /statement timeout/i.test(message) ? '過往報價載入逾時，請再試一次' : message,
    );
  }
  const rows = (data || []) as QuoteReferenceIndexRow[];
  const pitchingIds = [
    ...new Set(rows.map((row) => row.bwf_pitching_id?.trim() || '').filter(Boolean)),
  ];
  const pitchings = pitchingIds.length > 0 ? await fetchPmsPitchings({ ids: pitchingIds }) : [];
  const pitchingById = new Map(pitchings.map((row) => [row.id, row]));
  const clientNames = await loadQuoteClientNames(rows.map((row) => row.id));

  return rows.map((row) => {
    const pitching = row.bwf_pitching_id ? pitchingById.get(row.bwf_pitching_id) : undefined;
    const client = clientNames.get(row.id);
    return {
      id: row.id,
      quoteId: row.quote_id,
      version: row.version,
      totalAmount: amount(row.total_amount),
      totalHkdCost: amount(row.total_hkd_cost),
      createdAt: row.created_at,
      pitchingId: row.bwf_pitching_id,
      projectName: pitching?.pitching_name?.trim() || null,
      customerName: customerName(client?.company || '', client?.contact || '', pitching?.customer_name || null),
      industries: textList(row.industries),
      scopes: textList(row.scopes),
      grades: textList(row.grades),
      workPeriod: row.work_period?.trim() || null,
      itemCount: count(row.item_count),
      sizedItemCount: count(row.sized_item_count),
      sizeLt1200: count(row.size_lt_1200),
      size1200: count(row.size_1200_1600),
      size1600: count(row.size_1600_2000),
      sizeGe2000: count(row.size_ge_2000),
      customerType: pitching?.customer_type?.trim() || null,
      itemTraits: itemTraits(row.item_traits),
    };
  });
}
