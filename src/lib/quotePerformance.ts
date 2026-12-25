import { invokeEdgeFunctionDirect, invokeWithUserJwt } from '@/lib/invokeEdgeFunction';

export const PERFORMANCE_WINDOWS = [30, 60, 90, 120, 180, 360] as const;
export type PerformanceWindow = (typeof PERFORMANCE_WINDOWS)[number];

export type QuotePerformanceOutcome = 'won' | 'pending' | 'lost';

export interface WindowMetrics {
  days: number;
  quoted: number;
  won: number;
  pending: number;
  lost: number;
  hit_rate: number | null;
}

export interface StaffPerformanceRow {
  id: string;
  name: string;
  full_name: string | null;
  windows: Record<string, WindowMetrics>;
}

export interface QuotePerformanceDetailItem {
  id: string;
  pitching_code: string | null;
  pitching_name: string | null;
  customer_name: string | null;
  pm_id: string;
  pm_name: string;
  quoted_on: string;
  age_days: number;
  outcome: QuotePerformanceOutcome;
  converted_at: string | null;
  estimated_income: number | null;
  pitching_stages: string | null;
  quote_id: string | null;
}

export interface QuotePerformanceReport {
  as_of: string;
  as_of_date: string;
  windows: number[];
  staff: StaffPerformanceRow[];
  totals: Record<string, WindowMetrics>;
  details: QuotePerformanceDetailItem[];
}

export interface QuotePerformanceEmailPreview {
  ok: boolean;
  dry_run: boolean;
  report_date: string;
  recipients: string[];
  subject: string;
  html: string;
  text: string;
  report: QuotePerformanceReport;
}

export interface QuotePerformanceEmailSendResult {
  ok: boolean;
  report_date: string;
  recipients: string[];
  subject: string;
  results: Array<{
    recipient: string;
    status: 'sent' | 'skipped_already_sent' | 'failed';
    provider?: string;
    provider_id?: string | null;
    error?: string;
  }>;
}

export async function fetchQuotePerformanceReport(
  signal?: AbortSignal,
): Promise<QuotePerformanceReport> {
  const { data, error } = await invokeEdgeFunctionDirect<{
    ok?: boolean;
    report?: QuotePerformanceReport;
    error?: string;
  }>('fds-quote-performance', { action: 'report' }, { signal, timeoutMs: 60_000 });
  if (error) throw error;
  if (!data?.report) throw new Error(data?.error || '未能讀取報價表現資料');
  return data.report;
}

export async function previewQuotePerformanceEmail(): Promise<{
  data: QuotePerformanceEmailPreview | null;
  error: string | null;
}> {
  return invokeWithUserJwt<QuotePerformanceEmailPreview>('fds-quote-performance', {
    action: 'send_weekly',
    dry_run: true,
  });
}

export async function sendQuotePerformanceTestEmail(
  to: string[],
): Promise<{
  data: QuotePerformanceEmailSendResult | null;
  error: string | null;
}> {
  return invokeWithUserJwt<QuotePerformanceEmailSendResult>('fds-quote-performance', {
    action: 'send_weekly',
    test: true,
    to,
  });
}
