import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronsUpDown,
  Copy,
  Loader2,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  MCP_CONFIG_SNIPPET,
  UNIFIED_CONNECTIONS,
  type ApiMcpConnection,
  type ConnectionDirection,
  type ConnectionRiskLevel,
} from '@/data/apiMcpConnectionsData';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { confirm } from '@/components/ui/confirm-dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { supabase } from '@/lib/supabase';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

type StatLogEntry = {
  time: string | null;
  actor: string;
  action: string;
  status: string;
};

type StatEntry = {
  calls_30d?: number;
  last_called_at?: string | null;
  source_table?: string | null;
  logs?: StatLogEntry[];
};

type SettingRow = {
  connection_id: string;
  status: 'active' | 'paused';
  auth_expiry: string | null;
  notes: string | null;
  updated_by: string | null;
  updated_at: string | null;
};

type MergedConnection = ApiMcpConnection & {
  status: 'active' | 'paused';
  authExpiry: string;
  notes: string;
  updatedBy: string;
  updatedAt: string | null;
  calls30d: number | null;
  lastCalledAt: string | null;
  sourceTable: string | null;
  logs: StatLogEntry[];
  isInactive30d: boolean;
};

function formatRelativeTime(iso: string | null): string {
  if (!iso) return '尚無紀錄';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return '剛剛';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分鐘前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小時前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 365) return `${diffDay} 天前`;
  return `${Math.floor(diffDay / 365)} 年前`;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getRiskBadgeClass(riskLevel: ConnectionRiskLevel): string {
  if (riskLevel === 'high') {
    return 'border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300';
  }
  if (riskLevel === 'medium') {
    return 'border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300';
  }
  return 'border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300';
}

function getRiskDotColor(riskLevel: ConnectionRiskLevel): string {
  if (riskLevel === 'high') return 'bg-rose-500';
  if (riskLevel === 'medium') return 'bg-amber-500';
  return 'bg-emerald-500';
}

function RiskBadges({ item }: { item: MergedConnection }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getRiskBadgeClass(item.riskLevel)}`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${getRiskDotColor(item.riskLevel)}`} />
        {item.permissionLabel}
      </span>
      {item.billed && (
        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
          按量計費
        </span>
      )}
      {item.externalAI && (
        <span className="inline-flex items-center gap-1 rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-[11px] font-medium text-purple-700 dark:border-purple-800 dark:bg-purple-950/40 dark:text-purple-300">
          外部 AI
        </span>
      )}
    </div>
  );
}

function DirectionBadge({ direction }: { direction: ConnectionDirection }) {
  if (direction === 'mcp') {
    return (
      <span className="inline-flex shrink-0 items-center rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
        MCP
      </span>
    );
  }
  if (direction === 'inbound') {
    return (
      <span className="inline-flex shrink-0 items-center rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
        對外開放
      </span>
    );
  }
  return null;
}

export function ApiMcpConnectionsView() {
  const [viewMode, setViewMode] = useState<'admin' | 'dev'>('admin');
  const [quickFilter, setQuickFilter] = useState<'all' | 'high-risk' | 'billed' | 'mcp' | 'inactive'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);

  const [statsMap, setStatsMap] = useState<Record<string, StatEntry>>({});
  const [settingsMap, setSettingsMap] = useState<Record<string, SettingRow>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formAuthExpiry, setFormAuthExpiry] = useState('');
  const [formNotes, setFormNotes] = useState('');

  const loadAll = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(null);

    try {
      const db = supabase as unknown as {
        rpc: (fn: string) => Promise<{ data: Record<string, StatEntry> | null; error: { message: string } | null }>;
        from: (table: string) => {
          select: (cols: string) => Promise<{ data: SettingRow[] | null; error: { message: string } | null }>;
        };
      };

      const [statsRes, settingsRes] = await Promise.all([
        db.rpc('get_api_mcp_connection_stats'),
        db.from('api_mcp_connection_settings').select('*'),
      ]);

      const errs: string[] = [];
      if (statsRes.error) errs.push(statsRes.error.message);
      else setStatsMap(statsRes.data ?? {});

      if (settingsRes.error) errs.push(settingsRes.error.message);
      else {
        const map: Record<string, SettingRow> = {};
        for (const row of settingsRes.data ?? []) {
          map[row.connection_id] = row;
        }
        setSettingsMap(map);
      }

      if (errs.length > 0) setLoadError(errs.join('；'));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '載入資料失敗');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const mergedConnections = useMemo<MergedConnection[]>(() => {
    const now = Date.now();
    return UNIFIED_CONNECTIONS.map((item) => {
      const stat = statsMap[item.id] ?? null;
      const setting = settingsMap[item.id] ?? null;
      const calls30d = stat ? Number(stat.calls_30d ?? 0) : null;
      const lastCalledAt = stat?.last_called_at ?? null;
      const isInactive30d = Boolean(
        stat &&
          (calls30d === 0 ||
            (lastCalledAt && now - new Date(lastCalledAt).getTime() > THIRTY_DAYS_MS)),
      );
      return {
        ...item,
        status: setting?.status === 'paused' ? 'paused' : 'active',
        authExpiry: setting?.auth_expiry ?? '',
        notes: setting?.notes ?? '',
        updatedBy: setting?.updated_by ?? '',
        updatedAt: setting?.updated_at ?? null,
        calls30d,
        lastCalledAt,
        sourceTable: stat?.source_table ?? null,
        logs: Array.isArray(stat?.logs) ? stat.logs : [],
        isInactive30d,
      };
    });
  }, [settingsMap, statsMap]);

  const selectedItem = useMemo(
    () => mergedConnections.find((c) => c.id === selectedId) ?? null,
    [mergedConnections, selectedId],
  );

  useEffect(() => {
    if (!selectedItem) return;
    setFormAuthExpiry(selectedItem.authExpiry || '');
    setFormNotes(selectedItem.notes);
  }, [selectedItem]);

  const upsertSettings = async (payload: {
    connection_id: string;
    status: 'active' | 'paused';
    auth_expiry: string | null;
    notes: string | null;
  }) => {
    setSaving(true);
    try {
      const { data: userRes } = await supabase.auth.getUser();
      const updatedBy = userRes?.user?.email ?? 'admin';
      const row = {
        ...payload,
        updated_by: updatedBy,
        updated_at: new Date().toISOString(),
      };
      const db = supabase as unknown as {
        from: (table: string) => {
          upsert: (
            val: typeof row,
            opts: { onConflict: string },
          ) => Promise<{ error: { message: string } | null }>;
        };
      };
      const { error } = await db
        .from('api_mcp_connection_settings')
        .upsert(row, { onConflict: 'connection_id' });
      if (error) throw new Error(error.message);
      setSettingsMap((prev) => ({
        ...prev,
        [row.connection_id]: row as SettingRow,
      }));
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '無法更新連線治理設定');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGovernance = async () => {
    if (!selectedItem) return;
    const ok = await upsertSettings({
      connection_id: selectedItem.id,
      status: selectedItem.status,
      auth_expiry: formAuthExpiry || null,
      notes: formNotes.trim() || null,
    });
    if (ok) {
      toast.success(`已更新「${selectedItem.name}」的授權到期日與管理備註`);
    }
  };

  const handlePause = async (item: MergedConnection) => {
    const confirmed = await confirm({
      title: '確認暫停連線',
      description: `暫停「${item.name}」後將標記為已暫停狀態，受影響對象：${item.usedByTitle}。確定要暫停嗎？`,
      confirmLabel: '確認暫停',
      cancelLabel: '取消',
      destructive: true,
    });
    if (!confirmed) return;
    const ok = await upsertSettings({
      connection_id: item.id,
      status: 'paused',
      auth_expiry: item.authExpiry || null,
      notes: item.notes || null,
    });
    if (ok) {
      toast.success(`已將「${item.name}」標記為已暫停`);
    }
  };

  const handleResume = async (item: MergedConnection) => {
    const ok = await upsertSettings({
      connection_id: item.id,
      status: 'active',
      auth_expiry: item.authExpiry || null,
      notes: item.notes || null,
    });
    if (ok) {
      toast.success(`「${item.name}」已恢復為運行中`);
    }
  };

  const handleCopyMcp = async () => {
    try {
      await navigator.clipboard.writeText(MCP_CONFIG_SNIPPET);
      setCopiedMcp(true);
      toast.success('已複製 .cursor/mcp.json 範本');
      setTimeout(() => setCopiedMcp(false), 1800);
    } catch {
      toast.error('複製失敗，請展開範本手動複製');
    }
  };

  const visibleBaseConnections = useMemo(
    () =>
      viewMode === 'admin'
        ? mergedConnections.filter((c) => c.direction !== 'mcp')
        : mergedConnections,
    [mergedConnections, viewMode],
  );

  const categoryOptions = useMemo(
    () =>
      Array.from(new Set(visibleBaseConnections.map((c) => c.category))).sort((a, b) =>
        a.localeCompare(b, 'zh-Hant'),
      ),
    [visibleBaseConnections],
  );

  const kpis = useMemo(() => {
    const highRisk = visibleBaseConnections.filter((c) => c.riskLevel === 'high').length;
    const billed = visibleBaseConnections.filter((c) => c.billed).length;
    const tracked = visibleBaseConnections.filter((c) => c.calls30d !== null);
    const totalCalls30d = tracked.reduce((sum, c) => sum + (c.calls30d ?? 0), 0);
    const inactiveOrPaused = visibleBaseConnections.filter(
      (c) => c.status === 'paused' || c.isInactive30d,
    ).length;
    return {
      highRisk,
      billed,
      totalCalls30d,
      trackedCount: tracked.length,
      inactiveOrPaused,
    };
  }, [visibleBaseConnections]);

  const q = searchQuery.trim().toLowerCase();

  const filteredConnections = useMemo(() => {
    return visibleBaseConnections.filter((item) => {
      if (categoryFilter && item.category !== categoryFilter) return false;
      if (quickFilter === 'high-risk' && item.riskLevel !== 'high') return false;
      if (quickFilter === 'billed' && !item.billed && !item.externalAI) return false;
      if (quickFilter === 'mcp' && item.direction !== 'mcp') return false;
      if (quickFilter === 'inactive' && item.status !== 'paused' && !item.isInactive30d) {
        return false;
      }
      if (q) {
        const haystack = [
          item.name,
          item.category,
          item.purpose,
          item.permissionLabel,
          item.usedByTitle,
          item.usedByDetail,
          item.endpoint,
          item.callers ?? '',
          ...item.envKeys,
          ...item.functions,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [categoryFilter, q, quickFilter, visibleBaseConnections]);

  const handleSwitchViewMode = (nextMode: 'admin' | 'dev') => {
    setViewMode(nextMode);
    if (nextMode === 'admin') {
      if (quickFilter === 'mcp') setQuickFilter('all');
      if (categoryFilter === 'MCP 開發通道') setCategoryFilter('');
    }
  };

  const hasActiveFilters = Boolean(searchQuery.trim() || categoryFilter || quickFilter !== 'all');

  const clearFilters = () => {
    setSearchQuery('');
    setCategoryFilter('');
    setQuickFilter('all');
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      {/* 頁頭 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-extrabold tracking-tight text-foreground">
              API + MCP 連接
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
              <ShieldCheck className="h-3 w-3" />
              真實資料庫統計
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {viewMode === 'admin'
              ? '一眼掌握每個 API 的權限風險、影響對象與真實活躍度（已隱藏開發期 MCP）'
              : '檢視環境變數名稱（不暴露明文）、Endpoint、Project Ref 與關聯 Edge Functions'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 雙視角切換 Segmented Control */}
          <div className="flex items-center rounded-lg border border-border bg-muted p-0.5 text-xs">
            <button
              type="button"
              onClick={() => handleSwitchViewMode('admin')}
              className={`rounded-md px-3 py-1.5 font-semibold transition ${
                viewMode === 'admin'
                  ? 'bg-card text-indigo-700 shadow-sm dark:text-indigo-300'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              管理員視角
            </button>
            <button
              type="button"
              onClick={() => handleSwitchViewMode('dev')}
              className={`rounded-md px-3 py-1.5 font-semibold transition ${
                viewMode === 'dev'
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              開發者視角
            </button>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void loadAll(true)}
            disabled={refreshing || loading}
            className="h-8 gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            重新整理
          </Button>

          {viewMode === 'dev' && (
            <Button
              type="button"
              size="sm"
              onClick={() => void handleCopyMcp()}
              className="h-8 gap-1.5 text-xs"
            >
              {copiedMcp ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedMcp ? '已複製範本' : '複製 .cursor/mcp.json'}
            </Button>
          )}
        </div>
      </div>

      {/* 錯誤提示 */}
      {loadError && (
        <div className="shrink-0 border-b border-rose-200 bg-rose-50 px-5 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          部分即時資料載入失敗：{loadError}
        </div>
      )}

      {/* 4 張可點擊 KPI 摘要卡 */}
      <div className="grid shrink-0 grid-cols-2 gap-3 border-b border-border bg-muted/30 px-5 py-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setQuickFilter('high-risk')}
          className={`flex flex-col rounded-xl border bg-card p-3.5 text-left transition hover:shadow-sm ${
            quickFilter === 'high-risk'
              ? 'border-rose-400 ring-2 ring-rose-100 dark:ring-rose-900/50'
              : 'border-rose-200/80 dark:border-rose-900/50'
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
              高風險連線
            </span>
            <ShieldAlert className="h-4 w-4 text-rose-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-foreground">{kpis.highRisk}</span>
            <span className="text-xs text-muted-foreground">筆最高權限 / 可寫入</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setQuickFilter('billed')}
          className={`flex flex-col rounded-xl border bg-card p-3.5 text-left transition hover:shadow-sm ${
            quickFilter === 'billed'
              ? 'border-amber-400 ring-2 ring-amber-100 dark:ring-amber-900/50'
              : 'border-amber-200/80 dark:border-amber-900/50'
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
              按量計費 API
            </span>
            <Wallet className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-foreground">{kpis.billed}</span>
            <span className="text-xs text-muted-foreground">筆 AI / 通訊計費（不含自建）</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setQuickFilter('all')}
          className={`flex flex-col rounded-xl border bg-card p-3.5 text-left transition hover:shadow-sm ${
            quickFilter === 'all'
              ? 'border-indigo-400 ring-2 ring-indigo-100 dark:ring-indigo-900/50'
              : 'border-border'
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
              近 30 天總調用
            </span>
            <Activity className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-foreground">
              {loading ? '…' : kpis.totalCalls30d.toLocaleString()}
            </span>
            <span className="text-xs text-muted-foreground">
              次（已追蹤 {kpis.trackedCount} 筆）
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setQuickFilter('inactive')}
          className={`flex flex-col rounded-xl border bg-card p-3.5 text-left transition hover:shadow-sm ${
            quickFilter === 'inactive'
              ? 'border-slate-500 ring-2 ring-slate-200 dark:ring-slate-800'
              : 'border-border'
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-semibold text-foreground/80">
              暫停 / 30天未調用
            </span>
            <AlertTriangle className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-foreground">
              {loading ? '…' : kpis.inactiveOrPaused}
            </span>
            <span className="text-xs text-muted-foreground">筆建議檢視</span>
          </div>
        </button>
      </div>

      {/* 固定篩選列 */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border bg-card px-5 py-2.5">
        <div className="relative min-w-[220px] max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜尋系統名稱、權限、影響對象、Env Key 或函式…"
            className="h-8 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900"
          />
        </div>

        {/* 可搜尋類別下拉（Popover + Command，禁用原生 select） */}
        <Popover open={categoryOpen} onOpenChange={setCategoryOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              role="combobox"
              aria-expanded={categoryOpen}
              className="h-8 w-44 justify-between text-xs font-normal"
            >
              <span className="truncate">{categoryFilter || '全部類別'}</span>
              <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-52 p-0" align="start">
            <Command>
              <CommandInput placeholder="搜尋類別…" className="h-9 text-xs" />
              <CommandList>
                <CommandEmpty>找不到類別</CommandEmpty>
                <CommandGroup>
                  <CommandItem
                    value="全部類別"
                    onSelect={() => {
                      setCategoryFilter('');
                      setCategoryOpen(false);
                    }}
                    className="text-xs"
                  >
                    <Check
                      className={`mr-2 h-3.5 w-3.5 ${!categoryFilter ? 'opacity-100' : 'opacity-0'}`}
                    />
                    全部類別
                  </CommandItem>
                  {categoryOptions.map((cat) => (
                    <CommandItem
                      key={cat}
                      value={cat}
                      onSelect={() => {
                        setCategoryFilter(cat);
                        setCategoryOpen(false);
                      }}
                      className="text-xs"
                    >
                      <Check
                        className={`mr-2 h-3.5 w-3.5 ${categoryFilter === cat ? 'opacity-100' : 'opacity-0'}`}
                      />
                      {cat}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all' as const, label: `全部 (${visibleBaseConnections.length})` },
            { id: 'high-risk' as const, label: '高風險' },
            { id: 'billed' as const, label: '會扣款 / AI' },
            ...(viewMode === 'dev'
              ? [{ id: 'mcp' as const, label: 'MCP 開發通道' }]
              : []),
            { id: 'inactive' as const, label: '30天未調用' },
          ].map((pill) => {
            const active = quickFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setQuickFilter(pill.id)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  active
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            顯示 <strong className="text-foreground">{filteredConnections.length}</strong> /{' '}
            {visibleBaseConnections.length} 筆
          </span>
          {hasActiveFilters && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={clearFilters}
              className="h-7 px-2 text-xs text-indigo-600 dark:text-indigo-400"
            >
              清除篩選
            </Button>
          )}
        </div>
      </div>

      {/* 主表格區（唯一可捲動區域） */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {viewMode === 'dev' && (
          <details className="mb-4 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <summary className="cursor-pointer px-4 py-2.5 text-xs font-semibold text-foreground hover:bg-muted/50">
              展開查看 .cursor/mcp.json 範本（僅開發期本機使用，不含任何明文密鑰）
            </summary>
            <div className="border-t border-border bg-slate-950 p-4">
              <pre className="overflow-x-auto font-mono-data text-[11px] leading-relaxed text-slate-100">
                {MCP_CONFIG_SNIPPET}
              </pre>
            </div>
          </details>
        )}

        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="overflow-x-auto">
            {viewMode === 'admin' ? (
              <table className="w-full min-w-[920px] border-collapse text-left text-sm">
                <thead className="sticky top-0 z-10 border-b border-border bg-muted/60 text-xs font-bold text-muted-foreground">
                  <tr>
                    <th className="w-[290px] px-4 py-3">系統名稱 / 類別</th>
                    <th className="w-[240px] px-4 py-3">權限範圍 / 風險</th>
                    <th className="w-[220px] px-4 py-3">被誰使用（影響對象）</th>
                    <th className="w-[180px] px-4 py-3">狀態與最後調用</th>
                    <th className="w-[155px] px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filteredConnections.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-12 text-center text-sm text-muted-foreground">
                        找不到符合條件的 API 連線
                      </td>
                    </tr>
                  ) : (
                    filteredConnections.map((item) => {
                      const isPaused = item.status === 'paused';
                      return (
                        <tr
                          key={item.id}
                          className={`align-top transition-colors ${
                            isPaused
                              ? 'bg-muted/30 opacity-80 hover:bg-muted/50'
                              : 'hover:bg-muted/40'
                          }`}
                        >
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-foreground">{item.name}</span>
                              <DirectionBadge direction={item.direction} />
                            </div>
                            <div className="mt-0.5 text-[11px] font-medium text-muted-foreground">
                              {item.category}
                            </div>
                            <p
                              className="mt-1 line-clamp-2 text-xs leading-relaxed text-foreground/80"
                              title={item.purpose}
                            >
                              {item.purpose}
                            </p>
                          </td>

                          <td className="px-4 py-3">
                            <RiskBadges item={item} />
                          </td>

                          <td className="px-4 py-3">
                            <div className="text-sm font-medium text-foreground">
                              {item.usedByTitle}
                            </div>
                            <p
                              className="mt-0.5 line-clamp-2 text-xs text-muted-foreground"
                              title={item.usedByDetail}
                            >
                              {item.usedByDetail}
                            </p>
                          </td>

                          <td className="px-4 py-3">
                            {isPaused ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                                <span className="h-2 w-2 rounded-full bg-slate-400" />
                                已暫停
                              </span>
                            ) : item.calls30d === null ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                                <span className="h-2 w-2 rounded-full bg-slate-300" />
                                未接入日誌
                              </span>
                            ) : item.isInactive30d ? (
                              <span
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300"
                                title={item.lastCalledAt ? formatDateTime(item.lastCalledAt) : undefined}
                              >
                                <span className="h-2 w-2 rounded-full bg-amber-400" />
                                {formatRelativeTime(item.lastCalledAt)}
                              </span>
                            ) : (
                              <span
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                                title={item.lastCalledAt ? formatDateTime(item.lastCalledAt) : undefined}
                              >
                                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                                正常 · {formatRelativeTime(item.lastCalledAt)}
                              </span>
                            )}

                            {item.calls30d !== null && (
                              <div className="mt-1 text-xs text-muted-foreground">
                                近 30 天{' '}
                                <strong className="font-semibold text-foreground">
                                  {item.calls30d.toLocaleString()}
                                </strong>{' '}
                                次
                              </div>
                            )}

                            {item.authExpiry && (
                              <div className="mt-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                                到期：{item.authExpiry}
                              </div>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setSelectedId(item.id)}
                                className="h-7 px-2.5 text-xs"
                              >
                                詳情
                              </Button>
                              {isPaused ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={saving}
                                  onClick={() => void handleResume(item)}
                                  className="h-7 gap-1 border-emerald-300 bg-emerald-50 px-2.5 text-xs text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                                >
                                  <PlayCircle className="h-3.5 w-3.5" />
                                  恢復
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={saving}
                                  onClick={() => void handlePause(item)}
                                  className="h-7 gap-1 border-rose-300 px-2.5 text-xs text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-400"
                                >
                                  <PauseCircle className="h-3.5 w-3.5" />
                                  暫停
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full min-w-[960px] border-collapse text-left text-sm">
                <thead className="sticky top-0 z-10 border-b border-border bg-muted/60 text-xs font-bold text-muted-foreground">
                  <tr>
                    <th className="w-[260px] px-4 py-3">系統名稱 / Endpoint</th>
                    <th className="w-[290px] px-4 py-3">認證方式 / Secret Env Key 名稱</th>
                    <th className="px-4 py-3">關聯模組 / Edge Functions</th>
                    <th className="w-[140px] px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filteredConnections.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-12 text-center text-sm text-muted-foreground">
                        找不到符合條件的 API 或 MCP 連線
                      </td>
                    </tr>
                  ) : (
                    filteredConnections.map((item) => (
                      <tr
                        key={item.id}
                        className={`align-top transition-colors ${
                          item.status === 'paused'
                            ? 'bg-muted/30 opacity-80'
                            : 'hover:bg-muted/40'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-foreground">{item.name}</span>
                            <DirectionBadge direction={item.direction} />
                          </div>
                          <code className="mt-1 block break-all font-mono-data text-[11px] text-muted-foreground">
                            {item.endpoint}
                          </code>
                        </td>

                        <td className="px-4 py-3">
                          <div className="text-xs font-semibold text-foreground">{item.auth}</div>
                          {item.envKeys.length === 0 ? (
                            <span className="mt-1 inline-block text-xs text-muted-foreground">
                              無需金鑰（公開來源）
                            </span>
                          ) : (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {item.envKeys.map((k) => (
                                <code
                                  key={k}
                                  className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono-data text-[10px] font-semibold text-foreground"
                                >
                                  {k}
                                </code>
                              ))}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {item.functions.map((fn) => (
                              <span
                                key={fn}
                                className="rounded bg-indigo-50 px-2 py-0.5 font-mono-data text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300"
                              >
                                {fn}
                              </span>
                            ))}
                          </div>
                          {item.callers && (
                            <div className="mt-1.5 text-xs text-muted-foreground">
                              呼叫方：{item.callers}
                            </div>
                          )}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedId(item.id)}
                            className="h-7 px-2.5 text-xs"
                          >
                            詳情 / 審計
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* 右側滑出詳情 Drawer（共用 Sheet 元件） */}
      <Sheet
        open={Boolean(selectedItem)}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      >
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
          {selectedItem && (
            <>
              <SheetHeader className="shrink-0 border-b border-border bg-muted/40 px-6 py-4 text-left">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground">
                    {selectedItem.category}
                  </span>
                  <DirectionBadge direction={selectedItem.direction} />
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      selectedItem.status === 'paused'
                        ? 'bg-muted text-muted-foreground'
                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                    }`}
                  >
                    {selectedItem.status === 'paused' ? '已暫停' : '運行中'}
                  </span>
                </div>
                <SheetTitle className="mt-1 text-lg font-bold text-foreground">
                  {selectedItem.name}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {selectedItem.purpose}
                </SheetDescription>
              </SheetHeader>

              <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
                {/* 1. 權限與風險 */}
                <section>
                  <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    權限範圍與風險
                  </h3>
                  <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
                    <RiskBadges item={selectedItem} />
                    <p className="text-sm leading-relaxed text-foreground">
                      {selectedItem.permissionDetail}
                    </p>
                  </div>
                </section>

                {/* 2. 影響對象與治理設定（真實寫入 DB） */}
                <section>
                  <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    影響對象與管理設定
                  </h3>
                  <div className="space-y-4 rounded-xl border border-border bg-card p-4">
                    <div>
                      <div className="text-sm font-semibold text-foreground">
                        {selectedItem.usedByTitle}
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                        {selectedItem.usedByDetail}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 border-t border-border/70 pt-3">
                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-muted-foreground">
                          授權到期日（選填，建議 MCP 連線填寫）
                        </span>
                        <input
                          type="date"
                          value={formAuthExpiry}
                          onChange={(e) => setFormAuthExpiry(e.target.value)}
                          className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                        />
                      </label>

                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-muted-foreground">
                          管理備註
                        </span>
                        <textarea
                          rows={2}
                          value={formNotes}
                          onChange={(e) => setFormNotes(e.target.value)}
                          placeholder="記錄金鑰輪替提醒或注意事項"
                          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-muted-foreground">
                        {selectedItem.updatedAt
                          ? `上次更新：${formatDateTime(selectedItem.updatedAt)}（${selectedItem.updatedBy || '系統'}）`
                          : '尚未設定管理資料'}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        disabled={saving}
                        onClick={() => void handleSaveGovernance()}
                        className="h-8 gap-1.5 text-xs"
                      >
                        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        儲存設定
                      </Button>
                    </div>
                  </div>
                </section>

                {/* 3. 最近 5 筆真實調用紀錄 */}
                <section>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      最近 5 筆真實調用紀錄
                    </h3>
                    {selectedItem.sourceTable && (
                      <span className="rounded bg-muted px-2 py-0.5 font-mono-data text-[10px] font-medium text-foreground">
                        資料來源：{selectedItem.sourceTable}
                      </span>
                    )}
                  </div>

                  {selectedItem.logs.length > 0 ? (
                    <div className="space-y-2">
                      {selectedItem.logs.map((log, idx) => (
                        <div
                          key={`${log.time}-${idx}`}
                          className="flex items-start justify-between gap-3 rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-foreground">{log.actor}</div>
                            <div className="mt-0.5 break-words text-muted-foreground">
                              {log.action}
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                log.status === '失敗'
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              }`}
                            >
                              {log.status}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {formatDateTime(log.time)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
                      {selectedItem.sourceTable
                        ? `資料表 ${selectedItem.sourceTable} 目前尚無調用紀錄。`
                        : '此連線目前尚未接入資料庫審計日誌（不顯示模擬紀錄）。'}
                    </div>
                  )}
                </section>

                {/* 4. 技術設定細節 */}
                <section className="border-t border-border pt-5">
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    技術設定細節（僅顯示名稱，不暴露明文）
                  </h3>
                  <div className="space-y-3 text-xs">
                    <div>
                      <span className="mb-1 block text-muted-foreground">Endpoint / Project Ref</span>
                      <code className="block break-all rounded-lg bg-slate-950 px-3 py-2 font-mono-data text-slate-100">
                        {selectedItem.endpoint}
                      </code>
                    </div>

                    <div>
                      <span className="mb-1 block text-muted-foreground">認證方式</span>
                      <span className="font-semibold text-foreground">{selectedItem.auth}</span>
                    </div>

                    <div>
                      <span className="mb-1 block text-muted-foreground">Secret / Env Key 名稱</span>
                      {selectedItem.envKeys.length === 0 ? (
                        <span className="text-muted-foreground">無需金鑰（公開來源）</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedItem.envKeys.map((k) => (
                            <code
                              key={k}
                              className="rounded border border-border bg-muted px-2 py-1 font-mono-data text-[11px] font-semibold text-foreground"
                            >
                              {k}
                            </code>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <span className="mb-1 block text-muted-foreground">關聯 Edge Functions / 模組</span>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedItem.functions.map((fn) => (
                          <span
                            key={fn}
                            className="rounded bg-indigo-50 px-2 py-1 font-mono-data text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300"
                          >
                            {fn}
                          </span>
                        ))}
                      </div>
                    </div>

                    {selectedItem.direction === 'mcp' && (
                      <div>
                        <div className="mb-1 flex items-center justify-between">
                          <span className="text-muted-foreground">.cursor/mcp.json 範本</span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void handleCopyMcp()}
                            className="h-6 gap-1 px-2 text-[11px]"
                          >
                            {copiedMcp ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedMcp ? '已複製' : '複製設定'}
                          </Button>
                        </div>
                        <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono-data text-[11px] text-slate-100">
                          {MCP_CONFIG_SNIPPET}
                        </pre>
                      </div>
                    )}
                  </div>
                </section>
              </div>

              {/* Drawer Footer */}
              <div className="flex shrink-0 items-center justify-between border-t border-border bg-muted/40 px-6 py-3.5">
                <span className="text-xs text-muted-foreground">
                  管理員可直接標記暫停止血
                </span>
                {selectedItem.status === 'paused' ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={saving}
                    onClick={() => void handleResume(selectedItem)}
                    className="gap-1.5 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    恢復連線
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={saving}
                    onClick={() => void handlePause(selectedItem)}
                    className="gap-1.5 text-xs"
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    暫停連線
                  </Button>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
