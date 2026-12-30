import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Cog,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  Workflow,
} from 'lucide-react';
import { toast } from 'sonner';
import { AUTO_FLOWS, type AutoFlow } from '@/data/autoFlowsData';
import { TraditionalFlowchart } from '@/components/dashboard/admin/TraditionalFlowchart';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { confirm } from '@/components/ui/confirm-dialog';
import { CompactEmptyState } from '@/components/ui/empty-state';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { supabase } from '@/lib/supabase';

type CronStateRow = {
  jobname: string;
  schedule: string;
  active: boolean;
};

interface AutoFlowsViewProps {
  onNavigateView?: (view: string) => void;
}

export function AutoFlowsView({ onNavigateView }: AutoFlowsViewProps) {
  const [kindFilter, setKindFilter] = useState<'all' | 'notify' | 'process'>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(AUTO_FLOWS[0]?.id ?? '');
  const [cronStates, setCronStates] = useState<Record<string, CronStateRow>>({});
  const [loadingStates, setLoadingStates] = useState(true);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);

  const loadCronStates = useCallback(async () => {
    setLoadingStates(true);
    setStateError(null);
    const { data, error } = await (
      supabase as unknown as {
        rpc: (fn: string) => Promise<{ data: CronStateRow[] | null; error: { message: string } | null }>;
      }
    ).rpc('get_cron_job_states');
    if (error) {
      setStateError(error.message);
      setLoadingStates(false);
      return;
    }
    const map: Record<string, CronStateRow> = {};
    for (const row of data ?? []) {
      map[row.jobname] = row;
    }
    setCronStates(map);
    setLoadingStates(false);
  }, []);

  useEffect(() => {
    void loadCronStates();
  }, [loadCronStates]);

  const categories = useMemo(
    () => Array.from(new Set(AUTO_FLOWS.map((f) => f.category))).sort((a, b) => a.localeCompare(b, 'zh-Hant')),
    [],
  );

  const getFlowActive = useCallback(
    (flow: AutoFlow): boolean => {
      if (flow.cronJobNames.length === 0) return flow.enabled;
      const matches = flow.cronJobNames.map((name) => cronStates[name]).filter(Boolean);
      if (matches.length === 0) return flow.enabled;
      return matches.every((m) => m.active);
    },
    [cronStates],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return AUTO_FLOWS.filter((f) => {
      if (kindFilter !== 'all' && f.flowKind !== kindFilter) return false;
      if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
      if (!q) return true;
      return [f.name, f.category, f.handler, f.targets, f.summary, ...f.cronJobNames]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [categoryFilter, kindFilter, search]);

  const notifyFlows = useMemo(() => filtered.filter((f) => f.flowKind === 'notify'), [filtered]);
  const processFlows = useMemo(() => filtered.filter((f) => f.flowKind === 'process'), [filtered]);

  const selected = useMemo(
    () => filtered.find((f) => f.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  const handleToggleCron = async (flow: AutoFlow, nextActive: boolean) => {
    if (flow.cronJobNames.length === 0) return;
    const actionLabel = nextActive ? '啟用' : '停用';
    const ok = await confirm({
      title: `確定要${actionLabel}此定時排程？`,
      description: `「${flow.name}」（${flow.cronJobNames.join(', ')}）將立即在資料庫 pg_cron 中${actionLabel}，直接影響線上執行。`,
      confirmLabel: `確定${actionLabel}`,
      cancelLabel: '取消',
      destructive: !nextActive,
    });
    if (!ok) return;

    setTogglingId(flow.id);
    const { error } = await (
      supabase as unknown as {
        rpc: (
          fn: string,
          args: { p_jobnames: string[]; p_active: boolean; p_task_id: string | null },
        ) => Promise<{ error: { message: string } | null }>;
      }
    ).rpc('set_auto_flow_cron_active', {
      p_jobnames: flow.cronJobNames,
      p_active: nextActive,
      p_task_id: flow.taskId,
    });
    setTogglingId(null);

    if (error) {
      toast.error(`${actionLabel}失敗：${error.message}`);
      return;
    }
    toast.success(`已${actionLabel}「${flow.name}」`);
    await loadCronStates();
  };

  const renderFlowRow = (flow: AutoFlow) => {
    const active = getFlowActive(flow);
    const isSelected = flow.id === selected?.id;
    const isNotify = flow.flowKind === 'notify';
    return (
      <li key={flow.id}>
        <button
          type="button"
          onClick={() => setSelectedId(flow.id)}
          className={`w-full rounded-lg border px-3 py-2.5 text-left transition ${
            isSelected
              ? isNotify
                ? 'border-sky-400 bg-sky-50/90 dark:bg-sky-950/40'
                : 'border-violet-400 bg-violet-50/90 dark:bg-violet-950/40'
              : 'border-transparent hover:bg-muted/70'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold leading-snug text-foreground">{flow.name}</p>
            <Badge
              variant="outline"
              className={`shrink-0 px-1.5 py-0 text-[10px] ${
                active
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-slate-300 bg-slate-100 text-slate-600 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              {active ? '啟用中' : '已停用'}
            </Badge>
          </div>
          <p className="mt-1 truncate text-[11px] text-muted-foreground">
            {flow.scheduleHkt} · {flow.category}
          </p>
        </button>
      </li>
    );
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background text-foreground">
      {/* 固定頁頭與篩選列 */}
      <header className="shrink-0 border-b border-border bg-card px-4 py-3 md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <Workflow className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-foreground md:text-lg">
                定時自動流程
              </h1>
              <p className="text-xs text-muted-foreground">
                區分自動化通知與自動化處理流程，提供 1:1 標準 SVG 流程圖與真實 pg_cron 啟用／停用開關
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="bg-sky-100 text-sky-800 hover:bg-sky-100 dark:bg-sky-950 dark:text-sky-300">
              自動化通知 {AUTO_FLOWS.filter((f) => f.flowKind === 'notify').length}
            </Badge>
            <Badge className="bg-violet-100 text-violet-800 hover:bg-violet-100 dark:bg-violet-950 dark:text-violet-300">
              自動化處理 {AUTO_FLOWS.filter((f) => f.flowKind === 'process').length}
            </Badge>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void loadCronStates()}
              disabled={loadingStates}
              className="gap-1.5"
            >
              {loadingStates ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              重新載入狀態
            </Button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
            <Button
              type="button"
              size="sm"
              variant={kindFilter === 'all' ? 'default' : 'ghost'}
              className="h-8 text-xs"
              onClick={() => setKindFilter('all')}
            >
              全部（{AUTO_FLOWS.length}）
            </Button>
            <Button
              type="button"
              size="sm"
              variant={kindFilter === 'notify' ? 'default' : 'ghost'}
              className="h-8 gap-1 text-xs"
              onClick={() => setKindFilter('notify')}
            >
              <Bell className="h-3.5 w-3.5" />
              自動化通知
            </Button>
            <Button
              type="button"
              size="sm"
              variant={kindFilter === 'process' ? 'default' : 'ghost'}
              className="h-8 gap-1 text-xs"
              onClick={() => setKindFilter('process')}
            >
              <Cog className="h-3.5 w-3.5" />
              自動化處理流程
            </Button>
          </div>

          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="搜尋自動流程"
              value={search}
              placeholder="搜尋名稱、排程或函數…"
              className="h-9 pl-9 text-sm"
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>

          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="h-9 w-[160px] text-sm" aria-label="篩選子分類">
              <SelectValue placeholder="子分類" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部子分類</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {stateError && (
          <p className="mt-2 text-xs text-destructive">
            無法讀取即時 pg_cron 狀態：{stateError}（目前顯示靜態設定）
          </p>
        )}
      </header>

      {/* 左右分欄各自獨立滾動 */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[330px_minmax(0,1fr)]">
        <aside className="min-h-0 overflow-y-auto border-b border-border bg-card/50 p-3 lg:border-b-0 lg:border-r">
          {filtered.length === 0 ? (
            <CompactEmptyState icon={Workflow} title="找不到符合的流程" className="p-6" />
          ) : (
            <div className="space-y-4">
              {notifyFlows.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 px-2 text-xs font-bold text-sky-700 dark:text-sky-300">
                    <Bell className="h-3.5 w-3.5" />
                    自動化通知（{notifyFlows.length}）
                  </div>
                  <ul className="space-y-1">{notifyFlows.map(renderFlowRow)}</ul>
                </div>
              )}

              {processFlows.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 px-2 text-xs font-bold text-violet-700 dark:text-violet-300">
                    <Cog className="h-3.5 w-3.5" />
                    自動化處理流程（{processFlows.length}）
                  </div>
                  <ul className="space-y-1">{processFlows.map(renderFlowRow)}</ul>
                </div>
              )}
            </div>
          )}
        </aside>

        <main className="min-h-0 overflow-y-auto p-4 md:p-6">
          {selected ? (
            <div className="space-y-5">
              {/* 流程詳情卡 */}
              <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <Badge
                        className={
                          selected.flowKind === 'notify'
                            ? 'bg-sky-100 text-sky-800 hover:bg-sky-100 dark:bg-sky-950 dark:text-sky-300'
                            : 'bg-violet-100 text-violet-800 hover:bg-violet-100 dark:bg-violet-950 dark:text-violet-300'
                        }
                      >
                        {selected.flowKind === 'notify' ? '自動化通知' : '自動化處理流程'}
                      </Badge>
                      <Badge variant="outline">{selected.category}</Badge>
                      <Badge variant="secondary">
                        {selected.triggerType === 'pg_cron'
                          ? 'pg_cron'
                          : selected.triggerType === 'vercel_cron'
                            ? 'Vercel Cron'
                            : '手動觸發'}
                      </Badge>
                    </div>
                    <h2 className="text-lg font-bold text-foreground md:text-xl">
                      {selected.name}
                    </h2>
                    <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                      {selected.summary}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-2">
                    {selected.cronJobNames.length > 0 ? (
                      <div className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2">
                        <span className="text-xs font-medium text-foreground">
                          {getFlowActive(selected) ? '排程已啟用' : '排程已停用'}
                        </span>
                        <Switch
                          checked={getFlowActive(selected)}
                          disabled={togglingId === selected.id}
                          onCheckedChange={(checked) => void handleToggleCron(selected, checked)}
                          aria-label={`切換 ${selected.name} 排程`}
                        />
                      </div>
                    ) : (
                      <Badge variant="outline" className="text-xs">
                        無 pg_cron 開關
                      </Badge>
                    )}

                    {selected.controlLink && onNavigateView && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onNavigateView(selected.controlLink!)}
                        className="gap-1.5"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        {selected.controlLabel || '前往設定管理'}
                      </Button>
                    )}
                  </div>
                </div>

                <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-border/70 pt-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-muted-foreground">執行時間（HKT）</dt>
                    <dd className="mt-0.5 font-medium text-foreground">{selected.scheduleHkt}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Cron 表達式（UTC）</dt>
                    <dd className="mt-0.5 font-mono-data font-medium text-foreground">{selected.cron}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">處理函數（Handler）</dt>
                    <dd className="mt-0.5 break-all font-mono-data font-medium text-foreground">{selected.handler}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">目標系統／資料表</dt>
                    <dd className="mt-0.5 break-words font-medium text-foreground">{selected.targets}</dd>
                  </div>
                </dl>
              </section>

              {/* 傳統標準 SVG 流程圖 */}
              <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-foreground">流程圖（1:1 標準比例）</h3>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                    <span>膠囊：起點／終點</span>
                    <span>平行四邊形：讀取資料</span>
                    <span>矩形：處理動作</span>
                    <span>菱形：條件判斷</span>
                  </div>
                </div>
                <div className="rounded-lg border border-border/70 bg-muted/20 p-4">
                  <TraditionalFlowchart flow={selected} />
                </div>
              </section>
            </div>
          ) : (
            <div className="flex h-64 items-center justify-center">
              <CompactEmptyState icon={Workflow} title="請從左側選擇一條流程" />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
