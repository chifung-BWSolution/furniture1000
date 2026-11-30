import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  fetchPitchingPmOptions,
  fetchPmsPitchings,
  pitchingDisplayTitle,
  type PmsPitchingListItem,
} from '@/lib/pmsPitchings';
import { AsanaLinkButton } from '@/components/dashboard/AsanaLinkButton';
import { overlayPitchingFinancialsFromQuotes } from '@/lib/quotePitchingFinancials';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ListPageShell,
  ListTableCard,
  ListTableEmptyRow,
  ListTableLoadingRow,
  LIST_TABLE_TH_CLASS,
} from '@/components/dashboard/ListPageShell';
import {
  compareNullable,
  formatListDate,
  formatListMoney,
  pitchingStatusBadgeClass,
  pitchingStatusLabel,
  SortHeaderIcon,
  type ListSortDir,
} from '@/lib/listTableUtils';
import {
  countdownRemainingDays,
  isClosedPitchingStage,
  pitchingCountdownStart,
  pitchingReopenedAt,
  QUOTE_COUNTDOWN_DAYS,
  quoteCountdownOutcome,
} from '@/lib/quoteCountdown';

interface PmsPitchingGateProps {
  onSelect: (item: PmsPitchingListItem) => void;
  title?: string;
  subtitle?: string;
  /** Replaces the default “點擊任一列即可開始報價”. */
  rowHint?: string;
}

type SortKey =
  | 'enquiry_date'
  | 'remaining_days'
  | 'customer_type'
  | 'client_industry'
  | 'display_name'
  | 'service_type'
  | 'estimated_income'
  | 'estimated_gross_profit'
  | 'staff'
  | 'pitching_stages';

const PITCHING_PAGE_SIZE = 40;

function staffLabel(item: PmsPitchingListItem): string {
  const parts = [item.main_pm_name, item.main_designer_name]
    .map((x) => x?.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(' / ') : '—';
}

/**
 * Pitching picker for 傢俬報價的快速報價.
 * Overlays 預計收入／毛利 from `bwf_quote`. PM報價 pages must not use this component.
 */
export function PmsPitchingGate({ onSelect, title, subtitle, rowHint }: PmsPitchingGateProps) {
  const [search, setSearch] = useState('');
  const [mainPmId, setMainPmId] = useState('all');
  const [pmOptions, setPmOptions] = useState<Awaited<ReturnType<typeof fetchPitchingPmOptions>>>([]);
  const [pmOptionsStatus, setPmOptionsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [items, setItems] = useState<PmsPitchingListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('enquiry_date');
  const [sortDir, setSortDir] = useState<ListSortDir>('desc');
  const [activeId, setActiveId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const requestGenerationRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchPitchingPmOptions()
      .then((options) => {
        if (cancelled) return;
        setPmOptions(options);
        setPmOptionsStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setPmOptionsStatus('error');
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const generation = ++requestGenerationRef.current;
    scrollContainerRef.current?.scrollTo({ top: 0 });
    setLoading(true);
    setItems([]);
    setHasMore(true);
    setLoadError(null);
    const timer = window.setTimeout(async () => {
      try {
        const rows = await fetchPmsPitchings({
          search,
          mainPmId: mainPmId === 'all' ? undefined : mainPmId,
          limit: PITCHING_PAGE_SIZE + 1,
          offset: (currentPage - 1) * PITCHING_PAGE_SIZE,
          throwOnError: true,
        });
        if (cancelled || generation !== requestGenerationRef.current) return;
        // Prefer Contract Sum / GP from the latest Furniture quote when present.
        const withQuoteFinancials = await overlayPitchingFinancialsFromQuotes(rows.slice(0, PITCHING_PAGE_SIZE));
        if (cancelled || generation !== requestGenerationRef.current) return;
        setItems(withQuoteFinancials);
        setHasMore(rows.length > PITCHING_PAGE_SIZE);
      } catch {
        if (!cancelled) setLoadError('未能載入 PMS Pitching 列表');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, search.trim() ? 250 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, mainPmId, currentPage]);

  const sortedItems = useMemo(() => {
    const rows = [...items];
    rows.sort((a, b) => {
      switch (sortKey) {
        case 'enquiry_date':
          return compareNullable(
            a.enquiry_date ? new Date(a.enquiry_date).getTime() : null,
            b.enquiry_date ? new Date(b.enquiry_date).getTime() : null,
            sortDir,
          );
        case 'remaining_days':
          return compareNullable(
            countdownRemainingDays(
              pitchingCountdownStart(
                a.enquiry_date,
                a.modified_date,
                a.pitching_stages,
              ),
              QUOTE_COUNTDOWN_DAYS,
            ),
            countdownRemainingDays(
              pitchingCountdownStart(
                b.enquiry_date,
                b.modified_date,
                b.pitching_stages,
              ),
              QUOTE_COUNTDOWN_DAYS,
            ),
            sortDir,
          );
        case 'customer_type':
          return compareNullable(a.customer_type, b.customer_type, sortDir);
        case 'client_industry':
          return compareNullable(a.client_industry, b.client_industry, sortDir);
        case 'display_name':
          return compareNullable(
            pitchingDisplayTitle(a),
            pitchingDisplayTitle(b),
            sortDir,
          );
        case 'service_type':
          return compareNullable(a.service_type, b.service_type, sortDir);
        case 'estimated_income':
          return compareNullable(
            a.estimated_income == null ? null : Number(a.estimated_income),
            b.estimated_income == null ? null : Number(b.estimated_income),
            sortDir,
          );
        case 'estimated_gross_profit':
          return compareNullable(
            a.estimated_gross_profit == null
              ? null
              : Number(a.estimated_gross_profit),
            b.estimated_gross_profit == null
              ? null
              : Number(b.estimated_gross_profit),
            sortDir,
          );
        case 'staff':
          return compareNullable(staffLabel(a), staffLabel(b), sortDir);
        case 'pitching_stages':
          return compareNullable(a.pitching_stages, b.pitching_stages, sortDir);
        default:
          return 0;
      }
    });
    return rows;
  }, [items, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'enquiry_date' || key === 'remaining_days' ? 'desc' : 'asc');
    }
  };

  return (
    <ListPageShell
      title={title || '建立新報價單'}
      subtitle={
        subtitle ||
        '從 PMS Pitching 列表選擇一筆，系統會自動帶入報價資料'
      }
      search={search}
      onSearchChange={(value) => {
        setSearch(value);
        setCurrentPage(1);
      }}
      searchPlaceholder="搜尋 pitching code / 客戶名稱 / 提案名稱…"
      searchInputRef={inputRef}
      searchActions={
        <Select
          value={pmOptionsStatus === 'ready' ? mainPmId : ''}
          disabled={pmOptionsStatus !== 'ready'}
          onValueChange={(value) => {
            setMainPmId(value);
            setCurrentPage(1);
          }}
        >
          <SelectTrigger aria-label="主要 PM 篩選" className="h-10 w-36 shrink-0 rounded-xl bg-card sm:w-44">
            <SelectValue placeholder={pmOptionsStatus === 'error' ? '未能載入 PM' : '載入 PM…'} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">所有主要 PM</SelectItem>
            {pmOptions.map(({ id, name }) => (
              <SelectItem key={id} value={id}>{name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
      scrollContainerRef={scrollContainerRef}
    >
      <ListTableCard
        footer={
          !loading && sortedItems.length > 0
            ? `第 ${currentPage} 頁 · ${hasMore ? '還有更多結果' : '已到最後一頁'} · ${rowHint || '點擊任一列即可開始報價'}`
            : null
        }
      >
        <thead>
          <tr className="border-b border-border bg-muted/50">
            {(
              [
                ['enquiry_date', '查詢日期'],
                ['remaining_days', '剩餘天數'],
                ['customer_type', '客戶類型'],
                ['client_industry', '客戶產業'],
                ['display_name', '提案顯示名稱'],
                ['service_type', '服務類型'],
                ['estimated_income', '預計收入'],
                ['estimated_gross_profit', '預計毛利'],
                ['staff', '主要PM'],
                ['pitching_stages', 'Status'],
              ] as const
            ).map(([key, label]) => (
              <th key={key} className={LIST_TABLE_TH_CLASS}>
                <button
                  type="button"
                  onClick={() => toggleSort(key)}
                  className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
                >
                  {label}
                  <SortHeaderIcon active={sortKey === key} dir={sortDir} />
                </button>
              </th>
            ))}
            <th className={LIST_TABLE_TH_CLASS}>Asana</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <ListTableLoadingRow colSpan={11} label="載入 Pitching 列表…" />
          ) : sortedItems.length === 0 ? (
            <ListTableEmptyRow
              colSpan={11}
              message={
                loadError ||
                (search.trim() || mainPmId !== 'all'
                  ? '找不到符合篩選條件的 Pitching'
                  : '暫無 Pitching 資料')
              }
            />
          ) : (
            sortedItems.map((item) => {
              const selected = activeId === item.id;
              const title = pitchingDisplayTitle(item);
              const reopenedAt = pitchingReopenedAt(
                item.enquiry_date,
                item.modified_date,
                item.pitching_stages,
              );
              const days = countdownRemainingDays(
                pitchingCountdownStart(
                  item.enquiry_date,
                  item.modified_date,
                  item.pitching_stages,
                ),
                QUOTE_COUNTDOWN_DAYS,
              );
              const outcome = quoteCountdownOutcome(
                item.pitching_stages,
                days,
              );
              const won = outcome === 'won';
              const unsuccessful = outcome === 'unsuccessful';
              const closed =
                unsuccessful && isClosedPitchingStage(item.pitching_stages);
              return (
                <tr
                  key={item.id}
                  tabIndex={0}
                  onMouseEnter={() => setActiveId(item.id)}
                  onFocus={() => setActiveId(item.id)}
                  onClick={() => onSelect(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelect(item);
                    }
                  }}
                  className={cn(
                    'cursor-pointer border-b border-border/70 transition-colors last:border-b-0',
                    selected ? 'bg-primary/10' : 'hover:bg-accent/50',
                  )}
                >
                  <td className="whitespace-nowrap px-3 py-3 font-mono-data text-xs text-foreground">
                    {formatListDate(item.enquiry_date)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">
                    {days == null ? (
                      <span className="font-body text-xs text-muted-foreground">—</span>
                    ) : (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 font-body text-xs font-medium',
                          unsuccessful
                            ? 'text-rose-600'
                            : won || days > 14
                              ? 'text-emerald-600'
                              : 'text-amber-600',
                        )}
                        title={
                          won
                            ? `提案已成功（${item.pitching_stages}）`
                            : closed
                              ? `提案已結案（${item.pitching_stages}）`
                              : unsuccessful
                                ? `已超過 ${QUOTE_COUNTDOWN_DAYS} 日，報價不成功`
                                : reopenedAt
                                  ? `提案已復原，由 ${formatListDate(reopenedAt)} 重新計 ${QUOTE_COUNTDOWN_DAYS} 日`
                                  : `由查詢日期起計 ${QUOTE_COUNTDOWN_DAYS} 日`
                        }
                      >
                        <Clock className="h-3.5 w-3.5" />
                        {won
                          ? '已成功'
                          : unsuccessful
                            ? '不成功'
                            : `${days} 天`}
                      </span>
                    )}
                  </td>
                  <td className="max-w-[140px] px-3 py-3 font-body text-xs leading-snug text-foreground">
                    {item.customer_type || '—'}
                  </td>
                  <td className="max-w-[180px] px-3 py-3 font-body text-xs leading-snug text-foreground">
                    {item.client_industry?.trim() || '—'}
                  </td>
                  <td className="min-w-[220px] max-w-[320px] px-3 py-3">
                    <div className="truncate font-body text-sm font-semibold text-primary">
                      {title}
                    </div>
                    <div className="mt-0.5 truncate font-mono-data text-[11px] text-muted-foreground">
                      {item.pitching_code || '—'}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">
                    {item.service_type ? (
                      <span className="inline-flex rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 font-body text-[11px] font-medium text-violet-700">
                        {item.service_type}
                      </span>
                    ) : (
                      <span className="font-body text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono-data text-xs text-foreground">
                    {formatListMoney(item.estimated_income)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono-data text-xs text-foreground">
                    {formatListMoney(item.estimated_gross_profit)}
                  </td>
                  <td className="max-w-[160px] px-3 py-3 font-body text-xs text-foreground">
                    {staffLabel(item)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">
                    <span
                      className={cn(
                        'inline-flex rounded-md border px-2 py-0.5 font-body text-[11px] font-medium',
                        pitchingStatusBadgeClass(item.pitching_stages),
                      )}
                    >
                      {pitchingStatusLabel(item.pitching_stages)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">
                    <AsanaLinkButton asanaLink={item.asana_link} label={title} />
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </ListTableCard>
      {!loading && (items.length > 0 || currentPage > 1) ? (
        <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-3 text-xs text-muted-foreground">
          <span>第 {currentPage} 頁</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setCurrentPage((page) => page - 1)}>上一頁</Button>
            <Button variant="outline" size="sm" disabled={!!loadError || !hasMore} onClick={() => setCurrentPage((page) => page + 1)}>下一頁</Button>
          </div>
        </div>
      ) : null}
    </ListPageShell>
  );
}
