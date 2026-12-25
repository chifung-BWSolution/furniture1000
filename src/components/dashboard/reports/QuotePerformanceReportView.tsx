import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Loader2, Mail, RefreshCw, Send, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { buildQuoteEditorPath } from '@/lib/quoteRoutes';
import {
  PERFORMANCE_WINDOWS,
  fetchQuotePerformanceReport,
  previewQuotePerformanceEmail,
  sendQuotePerformanceTestEmail,
  type QuotePerformanceDetailItem,
  type QuotePerformanceEmailPreview,
  type QuotePerformanceReport,
  type WindowMetrics,
} from '@/lib/quotePerformance';

const moneyFmt = new Intl.NumberFormat('zh-HK', {
  style: 'currency',
  currency: 'HKD',
  currencyDisplay: 'code',
  maximumFractionDigits: 0,
});
const countFmt = new Intl.NumberFormat('zh-HK');

function formatRate(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

function formatDateTime(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('zh-HK', { timeZone: 'Asia/Hong_Kong' });
}

function OutcomeBadge({ outcome }: { outcome: QuotePerformanceDetailItem['outcome'] }) {
  if (outcome === 'won') {
    return (
      <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
        已成交
      </span>
    );
  }
  if (outcome === 'lost') {
    return (
      <span className="inline-flex rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
        未成交
      </span>
    );
  }
  return (
    <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
      跟進中
    </span>
  );
}

function MetricCard({
  label,
  value,
  sub,
  tone = 'default',
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'teal' | 'amber';
}) {
  const valueClass =
    tone === 'teal'
      ? 'text-teal-700 dark:text-teal-300'
      : tone === 'amber'
        ? 'text-amber-700 dark:text-amber-300'
        : 'text-foreground';
  return (
    <div className="rounded-xl border border-border/80 bg-card p-4 shadow-sm">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`mt-1.5 text-2xl font-bold tabular-nums ${valueClass}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-muted-foreground tabular-nums">{sub}</p>}
    </div>
  );
}

export function QuotePerformanceReportView({ isAdmin = false }: { isAdmin?: boolean }) {
  const [report, setReport] = useState<QuotePerformanceReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedWindow, setSelectedWindow] = useState<string>('90');

  const [detailFilter, setDetailFilter] = useState<{
    pmId: string | null;
    pmName: string;
    days: number;
  } | null>(null);

  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailPreview, setEmailPreview] = useState<QuotePerformanceEmailPreview | null>(null);
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [testRecipient, setTestRecipient] = useState('');
  const [sendingTest, setSendingTest] = useState(false);

  const load = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    fetchQuotePerformanceReport(signal)
      .then((data) => {
        setReport(data);
      })
      .catch((err: unknown) => {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : '未能載入報價表現資料');
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const activeTotals: WindowMetrics | undefined = report?.totals[selectedWindow];

  const chartData = useMemo(() => {
    if (!report) return [];
    return report.staff.map((person) => {
      const m = person.windows[selectedWindow];
      return {
        name: person.name,
        報價數: m?.quoted ?? 0,
        成交數: m?.won ?? 0,
        hitRate: m?.hit_rate != null ? Number((m.hit_rate * 100).toFixed(1)) : 0,
      };
    });
  }, [report, selectedWindow]);

  const detailItems = useMemo(() => {
    if (!report || !detailFilter) return [];
    return report.details.filter((item) => {
      if (item.age_days < 0 || item.age_days >= detailFilter.days) return false;
      if (detailFilter.pmId && item.pm_id !== detailFilter.pmId) return false;
      return true;
    });
  }, [report, detailFilter]);

  const openEmailPreview = async () => {
    setEmailModalOpen(true);
    setEmailLoading(true);
    setEmailError(null);
    setEmailPreview(null);
    const { data, error: previewErr } = await previewQuotePerformanceEmail();
    setEmailLoading(false);
    if (previewErr || !data) {
      setEmailError(previewErr || '未能產生電郵預覽');
      return;
    }
    setEmailPreview(data);
    if (!testRecipient && data.recipients.length > 0) {
      setTestRecipient(data.recipients[0]);
    }
  };

  const handleSendTest = async () => {
    const emails = testRecipient
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (emails.length === 0) {
      toast.error('請輸入至少一個收件電郵');
      return;
    }
    setSendingTest(true);
    const { data, error: sendErr } = await sendQuotePerformanceTestEmail(emails);
    setSendingTest(false);
    if (sendErr || !data?.ok) {
      const firstFail = data?.results?.find((r) => r.status === 'failed')?.error;
      toast.error(sendErr || firstFail || '測試電郵發送失敗');
      return;
    }
    toast.success(`已發送測試電郵至 ${emails.join(', ')}`);
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto bg-background text-foreground">
      <div className="mx-auto w-full max-w-none space-y-4 fds-page-padding">
        <section className="fds-page-header">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="fds-page-title">
                <TrendingUp className="h-5 w-5 text-primary" />
                報價表現
              </h1>
              <p className="fds-page-description">
                {report
                  ? `現職 ${report.staff.length} 位 FDS 同事 · 截至 ${report.as_of_date} · 每星期二 09:00 自動發送 Resend 電郵匯報`
                  : '計算每位現職 FDS 同事在 30 / 60 / 90 / 120 / 180 / 360 天的報價數、成交數及 Hit Rate。'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <Button type="button" variant="outline" onClick={() => void openEmailPreview()}>
                  <Mail className="mr-2 h-4 w-4" />
                  週報電郵預覽／發送測試
                </Button>
              )}
              <Button type="button" variant="outline" onClick={() => load()} disabled={loading}>
                {loading ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="mr-2 h-4 w-4" />
                )}
                重新整理
              </Button>
            </div>
          </div>
        </section>

        {error && (
          <section className="rounded-2xl border border-destructive/30 bg-card p-4 text-sm text-destructive shadow-sm">
            {error}
          </section>
        )}

        {loading && !report && (
          <div className="flex items-center gap-2 rounded-2xl border border-border/80 bg-card p-6 text-sm text-muted-foreground shadow-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在讀取報價表現數據…
          </div>
        )}

        {!loading && !error && report && report.staff.length === 0 && (
          <EmptyState
            title="找不到現職 FDS 同事"
            description="請確認 PMS 內 BWF 團隊的在職 PM 資料。"
          />
        )}

        {report && report.staff.length > 0 && (
          <>
            <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <ToggleGroup
                type="single"
                value={selectedWindow}
                onValueChange={(value) => {
                  if (value) setSelectedWindow(value);
                }}
                aria-label="選擇統計周期"
                className="flex-wrap justify-start"
              >
                {PERFORMANCE_WINDOWS.map((days) => (
                  <ToggleGroupItem
                    key={days}
                    value={String(days)}
                    variant="outline"
                    size="sm"
                    className="tabular-nums"
                  >
                    {days} 天
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <span className="text-xs text-muted-foreground">
                以下摘要與圖表顯示近 {selectedWindow} 天
              </span>
            </section>

            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MetricCard
                label={`總報價數（${selectedWindow} 天）`}
                value={countFmt.format(activeTotals?.quoted ?? 0)}
                sub={`現職 ${report.staff.length} 位同事合計`}
              />
              <MetricCard
                label={`成交數量（${selectedWindow} 天）`}
                value={countFmt.format(activeTotals?.won ?? 0)}
                sub={`未成交 ${countFmt.format(activeTotals?.lost ?? 0)}`}
                tone="teal"
              />
              <MetricCard
                label={`整體 Hit Rate（${selectedWindow} 天）`}
                value={formatRate(activeTotals?.hit_rate)}
                sub={`${countFmt.format(activeTotals?.won ?? 0)} / ${countFmt.format(activeTotals?.quoted ?? 0)}`}
                tone="teal"
              />
              <MetricCard
                label={`跟進中（${selectedWindow} 天）`}
                value={countFmt.format(activeTotals?.pending ?? 0)}
                sub="尚未結案或轉項"
                tone="amber"
              />
            </section>

            <section className="min-w-0 overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4 md:px-6">
                <h2 className="text-base font-semibold">
                  全周期同事表現總表（30 / 60 / 90 / 120 / 180 / 360 天）
                </h2>
                <p className="text-xs text-muted-foreground">點擊任一數字格查看該周期明細</p>
              </div>
              <Table className="min-w-[780px] border-t">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[180px]">同事</TableHead>
                    {PERFORMANCE_WINDOWS.map((days) => (
                      <TableHead key={days} className="text-right whitespace-nowrap">
                        {days} 天
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.staff.map((person) => (
                    <TableRow key={person.id}>
                      <TableCell className="font-medium">
                        <div>{person.name}</div>
                        {person.full_name && person.full_name !== person.name && (
                          <div className="text-xs font-normal text-muted-foreground">
                            {person.full_name}
                          </div>
                        )}
                      </TableCell>
                      {PERFORMANCE_WINDOWS.map((days) => {
                        const m = person.windows[String(days)];
                        return (
                          <TableCell key={days} className="p-0 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setDetailFilter({
                                  pmId: person.id,
                                  pmName: person.name,
                                  days,
                                })
                              }
                              className="w-full px-4 py-3 text-right transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            >
                              <div
                                className={`text-sm font-bold tabular-nums ${
                                  (m?.quoted ?? 0) > 0
                                    ? 'text-teal-700 dark:text-teal-300'
                                    : 'text-muted-foreground'
                                }`}
                              >
                                {formatRate(m?.hit_rate)}
                              </div>
                              <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                                {countFmt.format(m?.won ?? 0)} / {countFmt.format(m?.quoted ?? 0)}
                              </div>
                            </button>
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="font-bold">合計</TableCell>
                    {PERFORMANCE_WINDOWS.map((days) => {
                      const m = report.totals[String(days)];
                      return (
                        <TableCell key={days} className="p-0 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setDetailFilter({
                                pmId: null,
                                pmName: '全部現職同事',
                                days,
                              })
                            }
                            className="w-full px-4 py-3 text-right transition-colors hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          >
                            <div className="text-sm font-bold text-teal-700 tabular-nums dark:text-teal-300">
                              {formatRate(m?.hit_rate)}
                            </div>
                            <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                              {countFmt.format(m?.won ?? 0)} / {countFmt.format(m?.quoted ?? 0)}
                            </div>
                          </button>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                </TableFooter>
              </Table>
            </section>

            <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <div className="rounded-2xl border border-border/80 bg-card p-4 shadow-sm md:p-6">
                <h2 className="mb-4 text-base font-semibold">
                  近 {selectedWindow} 天報價與成交比較
                </h2>
                <div className="h-[280px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="報價數" fill="#0b1d2e" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="成交數" fill="#0f766e" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="min-w-0 overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm">
                <div className="px-4 py-4 md:px-6">
                  <h2 className="text-base font-semibold">近 {selectedWindow} 天明細統計</h2>
                </div>
                <Table className="border-t">
                  <TableHeader>
                    <TableRow>
                      <TableHead>同事</TableHead>
                      <TableHead className="text-right">報價</TableHead>
                      <TableHead className="text-right">成交</TableHead>
                      <TableHead className="text-right">跟進中</TableHead>
                      <TableHead className="text-right">未成交</TableHead>
                      <TableHead className="text-right">Hit Rate</TableHead>
                      <TableHead className="text-right">明細</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.staff.map((person) => {
                      const m = person.windows[selectedWindow];
                      return (
                        <TableRow key={person.id}>
                          <TableCell className="font-medium">{person.name}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {countFmt.format(m?.quoted ?? 0)}
                          </TableCell>
                          <TableCell className="text-right font-semibold text-teal-700 tabular-nums dark:text-teal-300">
                            {countFmt.format(m?.won ?? 0)}
                          </TableCell>
                          <TableCell className="text-right text-amber-700 tabular-nums dark:text-amber-300">
                            {countFmt.format(m?.pending ?? 0)}
                          </TableCell>
                          <TableCell className="text-right text-muted-foreground tabular-nums">
                            {countFmt.format(m?.lost ?? 0)}
                          </TableCell>
                          <TableCell className="text-right font-bold text-teal-700 tabular-nums dark:text-teal-300">
                            {formatRate(m?.hit_rate)}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setDetailFilter({
                                  pmId: person.id,
                                  pmName: person.name,
                                  days: Number(selectedWindow),
                                })
                              }
                            >
                              查看
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </section>
          </>
        )}
      </div>

      <Modal
        open={Boolean(detailFilter)}
        onOpenChange={(open) => {
          if (!open) setDetailFilter(null);
        }}
        title={
          detailFilter
            ? `${detailFilter.pmName} · 近 ${detailFilter.days} 天報價明細`
            : '報價明細'
        }
        description={detailFilter ? `共 ${detailItems.length} 筆提案紀錄` : undefined}
        className="max-w-5xl"
      >
        {detailItems.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">此周期內沒有報價紀錄。</p>
        ) : (
          <div className="max-h-[65vh] overflow-auto rounded-lg border">
            <Table className="min-w-[820px]">
              <TableHeader>
                <TableRow>
                  <TableHead>提案編號</TableHead>
                  <TableHead>項目 / 客戶</TableHead>
                  <TableHead>同事</TableHead>
                  <TableHead>詢價 / 報價日期</TableHead>
                  <TableHead>狀態</TableHead>
                  <TableHead>成交日期</TableHead>
                  <TableHead className="text-right">預估金額</TableHead>
                  <TableHead className="text-right">報價單</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detailItems.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap font-mono text-xs">
                      {item.pitching_code || '—'}
                    </TableCell>
                    <TableCell className="max-w-[260px]">
                      <div className="truncate font-medium">
                        {item.pitching_name || '未命名項目'}
                      </div>
                      {item.customer_name && (
                        <div className="truncate text-xs text-muted-foreground">
                          {item.customer_name}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{item.pm_name}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {item.quoted_on}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <OutcomeBadge outcome={item.outcome} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {formatDateTime(item.converted_at)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {item.estimated_income != null
                        ? moneyFmt.format(item.estimated_income)
                        : '—'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {item.quote_id ? (
                        <Link
                          to={buildQuoteEditorPath(item.quote_id)}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          開啟
                        </Link>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Modal>

      <Modal
        open={emailModalOpen}
        onOpenChange={setEmailModalOpen}
        title="每週二報價表現電郵預覽"
        description="每星期二香港時間 09:00 自動透過 Resend 發送"
        className="max-w-4xl"
      >
        <div className="space-y-4">
          {emailLoading && (
            <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在產生電郵預覽…
            </div>
          )}
          {emailError && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              {emailError}
            </div>
          )}
          {emailPreview && (
            <>
              <div className="grid gap-2 rounded-lg border bg-muted/40 p-3 text-xs">
                <div>
                  <span className="font-semibold text-muted-foreground">主旨：</span>
                  {emailPreview.subject}
                </div>
                <div>
                  <span className="font-semibold text-muted-foreground">預設收件人：</span>
                  {emailPreview.recipients.join(', ')}
                </div>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input
                  type="text"
                  value={testRecipient}
                  onChange={(e) => setTestRecipient(e.target.value)}
                  placeholder="輸入測試收件人電郵（多個以逗號分隔）"
                  className="flex-1"
                  aria-label="測試收件人電郵"
                />
                <Button
                  type="button"
                  onClick={() => void handleSendTest()}
                  disabled={sendingTest}
                >
                  {sendingTest ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="mr-2 h-4 w-4" />
                  )}
                  發送測試電郵
                </Button>
              </div>

              <div className="overflow-hidden rounded-lg border bg-white">
                <iframe
                  title="報價表現電郵預覽"
                  srcDoc={emailPreview.html}
                  sandbox=""
                  className="h-[520px] w-full border-0"
                />
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
