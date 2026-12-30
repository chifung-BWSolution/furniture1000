import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ClipboardList, GitCommitHorizontal, Search } from 'lucide-react';
import changelogData from '@/data/changelog.json';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CompactEmptyState } from '@/components/ui/empty-state';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type RawCommit = {
  hash: string;
  author: string;
  subject: string;
};

type ChangelogItem = {
  module: string;
  summary: string;
  commitCount: number;
  commits: RawCommit[];
};

type ChangelogDay = {
  date: string;
  totalCommits: number;
  items: ChangelogItem[];
};

type ChangelogPayload = {
  generatedAt: string;
  totalCommits: number;
  totalDays: number;
  days: ChangelogDay[];
};

const DATA = changelogData as ChangelogPayload;
const INITIAL_DAYS = 30;
const LOAD_MORE_STEP = 30;

const MODULE_BADGE_STYLES: Record<string, string> = {
  '傢俬報價': 'border-amber-300/70 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  'PM 報價': 'border-orange-300/70 bg-orange-50 text-orange-800 dark:bg-orange-950/40 dark:text-orange-300',
  '設計師選傢俬': 'border-sky-300/70 bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300',
  '產品管理': 'border-emerald-300/70 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  '網上發布': 'border-teal-300/70 bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300',
  '廠家目錄': 'border-indigo-300/70 bg-indigo-50 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300',
  'RFQ 採購': 'border-violet-300/70 bg-violet-50 text-violet-800 dark:bg-violet-950/40 dark:text-violet-300',
  '通知與排程': 'border-cyan-300/70 bg-cyan-50 text-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300',
  '供應商文件與解析': 'border-fuchsia-300/70 bg-fuchsia-50 text-fuchsia-800 dark:bg-fuchsia-950/40 dark:text-fuchsia-300',
  '3D 與 SKP 建模': 'border-purple-300/70 bg-purple-50 text-purple-800 dark:bg-purple-950/40 dark:text-purple-300',
  '權限與登入': 'border-rose-300/70 bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300',
};

function moduleBadgeClass(moduleName: string): string {
  return (
    MODULE_BADGE_STYLES[moduleName] ??
    'border-border bg-muted text-foreground/80'
  );
}

export function ChangelogView() {
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [visibleDays, setVisibleDays] = useState(INITIAL_DAYS);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const allModules = useMemo(() => {
    const counts = new Map<string, number>();
    for (const day of DATA.days) {
      for (const item of day.items) {
        counts.set(item.module, (counts.get(item.module) ?? 0) + item.commitCount);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, []);

  const filteredDays = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out: ChangelogDay[] = [];
    for (const day of DATA.days) {
      const items = day.items.filter((item) => {
        if (moduleFilter !== 'all' && item.module !== moduleFilter) return false;
        if (!q) return true;
        const inSummary = [day.date, item.module, item.summary].join(' ').toLowerCase().includes(q);
        const inCommits = item.commits.some((c) =>
          [c.hash, c.author, c.subject].join(' ').toLowerCase().includes(q),
        );
        return inSummary || inCommits;
      });
      if (items.length > 0) {
        out.push({
          date: day.date,
          totalCommits: items.reduce((sum, i) => sum + i.commitCount, 0),
          items,
        });
      }
    }
    return out;
  }, [moduleFilter, search]);

  const displayedDays = filteredDays.slice(0, visibleDays);
  const remainingDays = Math.max(0, filteredDays.length - displayedDays.length);

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background text-foreground">
      {/* 固定頁頭與篩選列 */}
      <header className="shrink-0 border-b border-border bg-card px-4 py-3 md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <ClipboardList className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-foreground md:text-lg">
                更新記錄
              </h1>
              <p className="text-xs text-muted-foreground">
                涵蓋完整 Git 歷史，按每日彙整為【模塊】繁體中文摘要（由 GitHub Actions 每日自動更新）
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary">總計 {DATA.totalCommits.toLocaleString()} 次提交</Badge>
            <Badge variant="outline">共 {DATA.totalDays} 個活躍日</Badge>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="搜尋更新記錄"
              value={search}
              placeholder="搜尋日期、模塊、功能摘要或提交者…"
              className="h-9 pl-9 text-sm"
              onChange={(event) => {
                setSearch(event.target.value);
                setVisibleDays(INITIAL_DAYS);
              }}
            />
          </div>
          <Select
            value={moduleFilter}
            onValueChange={(val) => {
              setModuleFilter(val);
              setVisibleDays(INITIAL_DAYS);
            }}
          >
            <SelectTrigger className="h-9 w-[200px] text-sm" aria-label="篩選模塊">
              <SelectValue placeholder="選擇模塊" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部模塊</SelectItem>
              {allModules.map(([name, count]) => (
                <SelectItem key={name} value={name}>
                  {name}（{count}）
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(search || moduleFilter !== 'all') && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setSearch('');
                setModuleFilter('all');
                setVisibleDays(INITIAL_DAYS);
              }}
            >
              清除篩選
            </Button>
          )}
        </div>
      </header>

      {/* 內部獨立滾動主列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        {displayedDays.length === 0 ? (
          <div className="flex h-64 items-center justify-center">
            <CompactEmptyState
              icon={ClipboardList}
              title="找不到符合條件的更新記錄"
            />
          </div>
        ) : (
          <div className="space-y-4">
            {displayedDays.map((day) => (
              <section
                key={day.date}
                className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
              >
                <div className="flex items-center justify-between border-b border-border/70 bg-muted/40 px-4 py-2.5">
                  <h2 className="font-mono-data text-sm font-bold text-foreground">
                    {day.date}
                  </h2>
                  <Badge variant="secondary" className="text-[11px]">
                    {day.totalCommits} 筆提交
                  </Badge>
                </div>

                <ul className="divide-y divide-border/60">
                  {day.items.map((item) => {
                    const key = `${day.date}::${item.module}`;
                    const open = Boolean(expandedKeys[key]);
                    return (
                      <li key={key} className="px-4 py-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2">
                            <span
                              className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${moduleBadgeClass(item.module)}`}
                            >
                              【{item.module}】
                            </span>
                            <p className="min-w-0 flex-1 text-sm leading-relaxed text-foreground">
                              {item.summary}
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => toggleExpand(key)}
                            className="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground"
                          >
                            {open ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                            查看明細（{item.commitCount}）
                          </Button>
                        </div>

                        {open && (
                          <div className="mt-2.5 rounded-lg border border-border/70 bg-muted/30 p-3">
                            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                              <GitCommitHorizontal className="h-3.5 w-3.5" />
                              原始 Git 提交紀錄（技術參考）
                            </p>
                            <ul className="space-y-1">
                              {item.commits.map((c) => (
                                <li
                                  key={c.hash}
                                  className="flex flex-wrap items-baseline gap-2 text-xs"
                                >
                                  <code className="rounded bg-background px-1.5 py-0.5 font-mono-data text-[11px] text-primary">
                                    {c.hash}
                                  </code>
                                  <span className="text-foreground">{c.subject}</span>
                                  <span className="text-[11px] text-muted-foreground">
                                    {c.author}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}

            {remainingDays > 0 && (
              <div className="flex justify-center pt-2 pb-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setVisibleDays((n) => n + LOAD_MORE_STEP)}
                >
                  載入更多日期（剩餘 {remainingDays} 天）
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
