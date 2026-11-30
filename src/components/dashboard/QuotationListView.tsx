import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, Clock, Copy, Mail, MessageSquare, Sofa, Trash2 } from 'lucide-react';
import { DESIGN_PROJECTS_PATH } from '@/lib/designProjectRoutes';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { Modal, ModalButton } from '@/components/ui/modal';
import {
  attachPitchingsToQuoteRows,
  fetchPitchingIdsForQuoteSearch,
  fetchPitchingsForQuoteRows,
  invalidatePmsPitchingsCache,
  pitchingDisplayTitle,
  type PmsPitchingListItem,
} from '@/lib/pmsPitchings';
import { AsanaLinkButton } from '@/components/dashboard/AsanaLinkButton';
import {
  ListPageShell,
  ListRefreshButton,
  ListTableCard,
  ListTableEmptyRow,
  ListTableLoadingRow,
  LIST_TABLE_TH_CLASS,
} from '@/components/dashboard/ListPageShell';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  compareNullable,
  formatListDate,
  formatListMoney,
  pitchingStatusBadgeClass,
  pitchingStatusLabel,
  quoteStatusBadgeClass,
  SortHeaderIcon,
  type ListSortDir,
} from '@/lib/listTableUtils';
import {
  canonicalStaffName,
  matchesStaffFilter,
  staffDisplayLabel,
} from '@/lib/staffDisplay';
import { compareQuoteVersion, displayQuoteVersion } from '@/lib/quoteVersions';
import { formatClientIndustryLabel } from '@/lib/clientIndustryDisplay';
import { normalizeQuoteDateInput } from '@/lib/quotationLocale';
import {
  isClosedPitchingStage,
  pitchingReopenedAt,
  QUOTE_COUNTDOWN_DAYS,
  quoteCountdownOutcome,
  quoteCountdownStart,
  quoteRemainingDays,
} from '@/lib/quoteCountdown';
import { moveQuoteToTrash, QUOTE_TRASH_STATUS } from '@/lib/quoteTrash';
import { BwfInquiryReplyPanel } from '@/components/dashboard/BwfInquiryReplyPanel';
import { QuoteEmailFollowUpModal } from '@/components/dashboard/QuoteEmailFollowUpModal';
import { CustomerQuoteRequestsModal } from '@/components/dashboard/CustomerQuoteRequestsModal';
import { usePlatformRole } from '@/hooks/use-platform-role';

import { attachQuoteListSiblings, fetchQuoteListPage, invalidateQuoteListCache, type QuoteRecord } from '@/lib/quoteListData';

type QuoteListRow = QuoteRecord & {
  pitching: PmsPitchingListItem | null;
};

interface QuotationListViewProps {
  onOpenQuote?: (quoteId: string, opts?: { quoteUuid?: string; version?: string }) => void;
  onCopyQuote?: (quoteUuid: string) => void;
  /** `large-amount` = 大金額投標 (>$50000)，其餘與報價單一覽相同。 */
  mode?: 'all' | 'large-amount';
}

const LARGE_AMOUNT_THRESHOLD = 50000;
const PAGE_SIZE = 40;
const QUOTE_PM_FILTER_OPTIONS = [
  'Luca Shen',
  'Mark Jiao',
  'Michael Lee',
  'Rachel Zhu',
  'Winnie Zhu',
  'Yanki Wu',
];
const LEGACY_QUOTE_PM_NAMES: Partial<Record<string, string>> = {
  'Mark Jiao': 'Mark',
  'Winnie Zhu': 'Winnie',
};

type SortKey =
  | 'created_date'
  | 'remaining_days'
  | 'customer_type'
  | 'client_industry'
  | 'display_name'
  | 'quote_status'
  | 'total_amount'
  | 'cost_price'
  | 'staff'
  | 'pitching_stages';

/** 建立日期 = 上次按「保存現有版本／版本審核」寫入的 quoteMeta.date，否則用列的 created_at。 */
function quoteCreatedAt(q: QuoteListRow): string {
  const meta = q.project_data?.quoteMeta as { date?: string } | undefined;
  const stored = typeof meta?.date === 'string' ? meta.date.trim() : '';
  if (stored) {
    const iso = normalizeQuoteDateInput(stored);
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return `${iso}T00:00:00`;
  }
  return q.created_at || q.modified_date || '';
}

/** Group by quote_id; each group sorted newest version first. */
function groupQuoteVersions(rows: QuoteRecord[]): Map<string, QuoteListRow[]> {
  const map = new Map<string, QuoteListRow[]>();
  for (const row of rows) {
    const list = map.get(row.quote_id) || [];
    list.push(row as QuoteListRow);
    map.set(row.quote_id, list);
  }
  for (const [key, list] of map) {
    list.sort((a, b) => -compareQuoteVersion(a.version, b.version));
    map.set(key, list);
  }
  return map;
}

function latestQuoteInGroup(versions: QuoteListRow[]): QuoteListRow {
  return versions[0];
}

/** 提案顯示名稱 = live PMS only（與快速報價 PmsPitchingGate 相同，不用 bwf_quote formData）. */
function quoteDisplayName(q: QuoteListRow): string {
  if (q.pitching) return pitchingDisplayTitle(q.pitching);
  // Orphan / legacy row without PMS link — show chain key rather than「未命名」.
  return q.quote_id?.trim() || '—';
}

function quotePitchingCode(q: QuoteListRow): string {
  return q.pitching?.pitching_code?.trim() || q.quote_id?.trim() || '—';
}

/** 報價單號 = bwf_quote.quote_id (PMS code only as enrichment fallback). */
function quoteCode(q: QuoteListRow): string {
  return (
    (q.quote_id || '').trim() ||
    q.pitching?.pitching_code?.trim() ||
    '—'
  );
}

function staffLabel(q: QuoteListRow): string {
  if (q.pitching) {
    const label = staffDisplayLabel([
      q.pitching.main_pm_name,
      q.pitching.main_designer_name,
    ]);
    if (label !== '—') return label;
  }
  return (
    canonicalStaffName(
      q.project_data?.formData?.projectManager?.trim() ||
        q.submitter?.trim() ||
        '',
    ) || '—'
  );
}

function quoteClientIndustry(q: QuoteListRow): string {
  return formatClientIndustryLabel(
    q.project_data?.formData?.clientIndustry,
    q.project_data?.formData?.clientIndustryOther,
  );
}

export function QuotationListView({
  onOpenQuote,
  onCopyQuote,
  mode = 'all',
}: QuotationListViewProps) {
  const isLargeAmount = mode === 'large-amount';
  const navigate = useNavigate();
  const [quotes, setQuotes] = useState<QuoteListRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [pitchingStatusFilter, setPitchingStatusFilter] = useState('__all__');
  const [staffFilter, setStaffFilter] = useState('__all__');
  const [deleteTarget, setDeleteTarget] = useState<QuoteListRow | null>(null);
  const [emailTarget, setEmailTarget] = useState<QuoteListRow | null>(null);
  const [requestsTarget, setRequestsTarget] = useState<QuoteListRow | null>(null);
  const { profileRole } = usePlatformRole();
  // FDS-15 郵件模板／跟進沿用 RPC 的角色限制：admin、uploader、PM。
  const canUseQuoteEmail = ['admin', 'uploader', 'pm'].includes((profileRole ?? '').toLowerCase());
  const [isDeleting, setIsDeleting] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('created_date');
  const [sortDir, setSortDir] = useState<ListSortDir>('desc');
  const [expandedQuoteIds, setExpandedQuoteIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  /** Initial rows stay hidden until sibling versions and PMS titles are ready. */
  const [isEnriching, setIsEnriching] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const fetchGenRef = useRef(0);
  const loadedOffsetRef = useRef(0);
  const loadingMoreRef = useRef(false);
  /** Total row count once the independent count request lands. */
  const totalCountRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  /** More pages exist when the count is known, else fall back to a full page. */
  const hasMoreRows = useCallback((loaded: number, lastPageSize: number) => {
    const known = totalCountRef.current;
    if (known != null) return loaded < known;
    return lastPageSize === PAGE_SIZE;
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const fetchQuotePage = useCallback(
    async (from: number) => {
      // The exact total rides along with the first page (Content-Range), so the
      // list costs one request instead of a page request plus a separate count.
      // Pitching name / customer matches live in PMS; quote fields are filtered in SQL.
      const pitchingIds = debouncedSearch
        ? await fetchPitchingIdsForQuoteSearch(debouncedSearch)
        : [];
      return fetchQuoteListPage(
        from,
        PAGE_SIZE,
        from === 0,
        isLargeAmount,
        debouncedSearch,
        pitchingIds,
      );
    },
    [debouncedSearch, isLargeAmount],
  );

  const attachSiblings = useCallback(attachQuoteListSiblings, []);

  const appendQuotePage = useCallback(
    async (from: number, gen: number) => {
      const page = await fetchQuotePage(from);
      if (gen !== fetchGenRef.current) return null;
      if (page.rows.length === 0) {
        loadedOffsetRef.current = from;
        setQuotes([]);
        setHasMore(false);
        return page;
      }
      // Sibling versions and live PMS titles are independent — fetch together.
      const [withSiblings, pitchings] = await Promise.all([
        attachSiblings(page.rows),
        fetchPitchingsForQuoteRows(page.rows),
      ]);
      if (gen !== fetchGenRef.current) return null;
      const siblingOnly = withSiblings.filter((row) => !page.rows.some((pageRow) => pageRow.id === row.id));
      const siblingPitchings = siblingOnly.length > 0
        ? await fetchPitchingsForQuoteRows(siblingOnly)
        : [];
      if (gen !== fetchGenRef.current) return null;
      const withPitch = attachPitchingsToQuoteRows(withSiblings, [...pitchings, ...siblingPitchings]);
      setQuotes(withPitch);
      loadedOffsetRef.current = from + page.rows.length;
      setHasMore(hasMoreRows(loadedOffsetRef.current, page.rows.length));
      return page;
    },
    [attachSiblings, fetchQuotePage, hasMoreRows],
  );

  const fetchQuotes = useCallback(async (force = false) => {
    const gen = ++fetchGenRef.current;
    loadedOffsetRef.current = 0;
    totalCountRef.current = null;
    setIsLoading(true);
    setIsLoadingMore(false);
    loadingMoreRef.current = false;
    setIsEnriching(false);
    setHasMore(false);
    setTotalCount(null);
    if (force) {
      invalidateQuoteListCache();
      invalidatePmsPitchingsCache();
    }
    try {
      const first = await fetchQuotePage(0);
      if (gen !== fetchGenRef.current) return;
      totalCountRef.current = first.count;
      setTotalCount(first.count);
      // Publish the initial page only after sibling versions and PMS details
      // are ready, so the table does not render once with placeholder data and
      // then visibly reshuffle when enrichment completes.
      setIsEnriching(true);
      // Sibling versions and live PMS titles do not depend on each other.
      const [withSiblings, pitchings] = await Promise.all([
        attachSiblings(first.rows),
        fetchPitchingsForQuoteRows(first.rows),
      ]);
      if (gen !== fetchGenRef.current) return;
      const siblingOnly = withSiblings.filter((row) => !first.rows.some((pageRow) => pageRow.id === row.id));
      const siblingPitchings = siblingOnly.length > 0
        ? await fetchPitchingsForQuoteRows(siblingOnly)
        : [];
      if (gen !== fetchGenRef.current) return;
      const enriched = attachPitchingsToQuoteRows(withSiblings, [...pitchings, ...siblingPitchings]);
      setQuotes(enriched);
      setCurrentPage(1);
      loadedOffsetRef.current = first.rows.length;
      // Pagination is on demand — never scan the remaining pages in the background.
      setHasMore(hasMoreRows(first.rows.length, first.rows.length));
      setIsEnriching(false);
      setIsLoading(false);
    } catch (err: unknown) {
      if (gen !== fetchGenRef.current) return;
      const message = err instanceof Error
        ? err.message
        : typeof err === 'object' && err && 'message' in err
          ? String((err as { message?: string }).message || '')
          : '無法載入報價單列表';
      const denied = message.includes('permission')
        || (typeof err === 'object' && err && 'code' in err && (err as { code?: string }).code === '42501');
      toast.error(denied ? '沒有權限查看內部報價' : '載入失敗', {
        description: denied ? '成本、廠家和毛利只開放給管理員和上載帳號。' : message,
      });
    } finally {
      if (gen === fetchGenRef.current) {
        setIsLoading(false);
        setIsLoadingMore(false);
        setIsEnriching(false);
      }
    }
  }, [attachSiblings, fetchQuotePage, hasMoreRows, isLargeAmount]);

  const goToQuotePage = useCallback(async (page: number) => {
    if (isLoading || isEnriching || loadingMoreRef.current || page < 1) return;
    const totalPages = totalCount == null ? null : Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    if (totalPages != null && page > totalPages) return;
    const gen = fetchGenRef.current;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    setIsLoading(true);
    try {
      await appendQuotePage((page - 1) * PAGE_SIZE, gen);
      if (gen === fetchGenRef.current) {
        setCurrentPage(page);
        scrollContainerRef.current?.scrollTo({ top: 0 });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '無法載入報價頁面';
      toast.error('載入失敗', { description: message });
    } finally {
      loadingMoreRef.current = false;
      if (gen === fetchGenRef.current) {
        setIsLoadingMore(false);
        setIsLoading(false);
      }
    }
  }, [appendQuotePage, isEnriching, isLoading, totalCount]);

  useEffect(() => {
    fetchQuotes();
    return () => {
      fetchGenRef.current += 1;
    };
  }, [fetchQuotes]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isDeleting) return;
    setIsDeleting(true);
    try {
      await moveQuoteToTrash(deleteTarget.id);

      setQuotes((prev) => prev.filter((q) => q.id !== deleteTarget.id));
      toast.success('已移入回收桶', {
        description: `${quoteCode(deleteTarget)} 可在報價回收桶還原`,
      });
      setDeleteTarget(null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '無法移入回收桶';
      toast.error('移入失敗', { description: message });
    } finally {
      setIsDeleting(false);
    }
  };

  const quoteGroups = useMemo(() => groupQuoteVersions(quotes), [quotes]);

  const pitchingStatusFilterOptions = useMemo(() => {
    const labels = new Set<string>();
    for (const versions of quoteGroups.values()) {
      const latest = latestQuoteInGroup(versions);
      const label = pitchingStatusLabel(latest.pitching?.pitching_stages);
      if (label && label !== '—') labels.add(label);
    }
    return Array.from(labels).sort((a, b) => a.localeCompare(b, 'en'));
  }, [quoteGroups]);

  const filteredLatestQuotes = useMemo(() => {
    const latestRows = [...quoteGroups.values()].map(latestQuoteInGroup);

    let rows = latestRows;

    if (isLargeAmount) {
      rows = rows.filter(
        (q) => Number(q.total_amount || 0) > LARGE_AMOUNT_THRESHOLD,
      );
    }

    if (pitchingStatusFilter !== '__all__') {
      rows = rows.filter(
        (q) =>
          pitchingStatusLabel(q.pitching?.pitching_stages) ===
          pitchingStatusFilter,
      );
    }

    if (staffFilter !== '__all__') {
      const legacyName = LEGACY_QUOTE_PM_NAMES[staffFilter];
      rows = rows.filter((q) => {
        const names = [
          q.pitching?.main_pm_name,
          q.pitching?.main_designer_name,
          q.project_data?.formData?.projectManager,
          q.submitter,
        ];
        return matchesStaffFilter(names, staffFilter)
          || (legacyName !== undefined && matchesStaffFilter(names, legacyName));
      });
    }

    return rows;
  }, [
    isLargeAmount,
    pitchingStatusFilter,
    quoteGroups,
    staffFilter,
  ]);

  const sortedLatestQuotes = useMemo(() => {
    const rows = [...filteredLatestQuotes];
    rows.sort((a, b) => {
      switch (sortKey) {
        case 'created_date': {
          const aDate = quoteCreatedAt(a);
          const bDate = quoteCreatedAt(b);
          return compareNullable(
            aDate ? new Date(aDate).getTime() : null,
            bDate ? new Date(bDate).getTime() : null,
            sortDir,
          );
        }
        case 'remaining_days':
          return compareNullable(
            quoteRemainingDays(quoteCountdownStart(quoteCreatedAt(a), a.pitching)),
            quoteRemainingDays(quoteCountdownStart(quoteCreatedAt(b), b.pitching)),
            sortDir,
          );
        case 'customer_type':
          return compareNullable(
            a.pitching?.customer_type,
            b.pitching?.customer_type,
            sortDir,
          );
        case 'client_industry':
          return compareNullable(
            quoteClientIndustry(a),
            quoteClientIndustry(b),
            sortDir,
          );
        case 'display_name':
          return compareNullable(
            quoteDisplayName(a),
            quoteDisplayName(b),
            sortDir,
          );
        case 'quote_status':
          return compareNullable(
            `${a.version} ${a.status}`,
            `${b.version} ${b.status}`,
            sortDir,
          );
        case 'total_amount':
          return compareNullable(a.total_amount, b.total_amount, sortDir);
        case 'cost_price':
          return compareNullable(a.cost_price, b.cost_price, sortDir);
        case 'staff':
          return compareNullable(staffLabel(a), staffLabel(b), sortDir);
        case 'pitching_stages':
          return compareNullable(
            a.pitching?.pitching_stages,
            b.pitching?.pitching_stages,
            sortDir,
          );
        default:
          return 0;
      }
    });
    return rows;
  }, [filteredLatestQuotes, sortKey, sortDir]);

  const toggleQuoteVersions = (quoteId: string) => {
    setExpandedQuoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(quoteId)) next.delete(quoteId);
      else next.add(quoteId);
      return next;
    });
  };

  const displayRows = useMemo(() => {
    const rows: Array<{
      quote: QuoteListRow;
      quoteId: string;
      isOlderVersion: boolean;
      versionCount: number;
      showExpandControl: boolean;
      expanded: boolean;
    }> = [];

    for (const latest of sortedLatestQuotes) {
      const versions = quoteGroups.get(latest.quote_id) || [latest];
      const expanded = expandedQuoteIds.has(latest.quote_id);
      const visible = expanded ? versions : [versions[0]];
      visible.forEach((quote, index) => {
        rows.push({
          quote,
          quoteId: latest.quote_id,
          isOlderVersion: index > 0,
          versionCount: versions.length,
          showExpandControl: index === 0 && versions.length > 1,
          expanded,
        });
      });
    }
    return rows;
  }, [sortedLatestQuotes, quoteGroups, expandedQuoteIds]);

  const [activeId, setActiveId] = useState<string | null>(null);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(
        key === 'created_date' ||
          key === 'remaining_days' ||
          key === 'total_amount'
          ? 'desc'
          : 'asc',
      );
    }
  };

  const deleteLabel = deleteTarget
    ? [quoteCode(deleteTarget), quoteDisplayName(deleteTarget)]
        .filter(Boolean)
        .join(' · ')
    : '';

  const emptyMessage = useMemo(() => {
    const parts: string[] = [];
    if (pitchingStatusFilter !== '__all__') parts.push(pitchingStatusFilter);
    if (staffFilter !== '__all__') parts.push(staffFilter);
    if (parts.length > 0 && searchQuery.trim()) {
      return `找不到「${parts.join(' · ')}」且符合「${searchQuery.trim()}」的報價`;
    }
    if (parts.length > 0) {
      return `找不到「${parts.join(' · ')}」的報價`;
    }
    if (searchQuery.trim()) {
      return `找不到「${searchQuery.trim()}」`;
    }
    return isLargeAmount
      ? '尚無報價金額大於 $50,000 的記錄'
      : '尚無報價記錄';
  }, [isLargeAmount, pitchingStatusFilter, searchQuery, staffFilter]);

  return (
    <>
      {!isLargeAmount && <BwfInquiryReplyPanel />}
      <ListPageShell
        title={isLargeAmount ? '大金額投標 (>$50000)' : '報價單一覽'}
        subtitle={
          isLargeAmount
            ? '顯示報價金額大於 $50,000 的報價記錄（含關聯 PMS Pitching），預設按建立日期由近到遠'
            : '管理和追蹤所有已提交的報價記錄（含關聯 PMS Pitching）'
        }
        search={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="搜尋 pitching code / 客戶名稱 / 提案名稱 / 提交者…"
        scrollContainerRef={scrollContainerRef}
        searchLeading={
          <>
            <Select
              value={pitchingStatusFilter}
              onValueChange={setPitchingStatusFilter}
            >
              <SelectTrigger
                className="h-10 w-[168px] shrink-0 rounded-xl border-border bg-card font-body text-sm shadow-sm"
                aria-label="篩選 Pitching 狀態"
              >
                <SelectValue placeholder="狀態" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">全部狀態</SelectItem>
                {pitchingStatusFilterOptions.map((label) => (
                  <SelectItem key={label} value={label}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={staffFilter} onValueChange={setStaffFilter}>
              <SelectTrigger
                className="h-10 w-[168px] shrink-0 rounded-xl border-border bg-card font-body text-sm shadow-sm"
                aria-label="篩選主要 PM"
              >
                <SelectValue placeholder="主要PM" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">全部 PM</SelectItem>
                {QUOTE_PM_FILTER_OPTIONS.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
        searchActions={
          <div className="flex shrink-0 items-center gap-2">
            {!isLargeAmount ? (
              <button
                type="button"
                onClick={() => navigate(DESIGN_PROJECTS_PATH)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-card px-3 font-body text-sm font-semibold text-foreground shadow-sm hover:bg-muted"
                title="平面圖、房間、配置傢俬、邀請客戶"
              >
                <Sofa className="h-4 w-4 text-primary" />
                設計方案
              </button>
            ) : null}
            <ListRefreshButton onClick={() => void fetchQuotes(true)} loading={isLoading} />
          </div>
        }
      >
        <ListTableCard
          minWidthClassName="min-w-[1280px]"
          footer={
            !isLoading && (displayRows.length > 0 || hasMore || (totalCount ?? 0) > PAGE_SIZE) ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  已顯示最新 {sortedLatestQuotes.length} 張報價
                  {totalCount != null ? ` · 共 ${totalCount} 張報價` : ''}
                  {' · '}
                  {sortedLatestQuotes.reduce(
                    (sum, row) =>
                      sum + (quoteGroups.get(row.quote_id)?.length || 1),
                    0,
                  )}{' '}
                  個版本紀錄
                  {isEnriching ? ' · 正在補上提案標題…' : ''}
                  {isLoadingMore ? ' · 正在載入報價頁面…' : ''}
                  {hasMore &&
                  !isLoadingMore &&
                  !isEnriching &&
                  (pitchingStatusFilter !== '__all__' || staffFilter !== '__all__')
                    ? ' · 狀態／PM 篩選僅套用目前頁面'
                    : ''}
                </span>
                <div className="flex items-center gap-2">
                  <span>第 {currentPage}{totalCount != null ? ` / ${Math.max(1, Math.ceil(totalCount / PAGE_SIZE))}` : ''} 頁</span>
                  <button type="button" disabled={currentPage <= 1 || isLoading || isEnriching} onClick={() => void goToQuotePage(currentPage - 1)} className="rounded-lg border border-border bg-background px-2.5 py-1 font-body text-[11px] font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50">上一頁</button>
                  <button type="button" disabled={!hasMore || isLoading || isEnriching} onClick={() => void goToQuotePage(currentPage + 1)} className="rounded-lg border border-border bg-background px-2.5 py-1 font-body text-[11px] font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50">下一頁</button>
                </div>
              </div>
            ) : null
          }
        >
          <thead>
            <tr className="border-b border-border bg-muted/50">
              {(
                [
                  ['created_date', '建立日期'],
                  ['display_name', '提案顯示名稱'],
                  ['remaining_days', '剩餘天數'],
                  ['customer_type', '客戶類型'],
                  ['client_industry', '客戶產業'],
                  ['quote_status', '報價狀態'],
                  ['total_amount', '報價金額'],
                  ['cost_price', '成本'],
                  ['staff', '主要PM'],
                  ['pitching_stages', 'Pitching'],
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
              <th className={LIST_TABLE_TH_CLASS}>
                <span className="sr-only">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <ListTableLoadingRow colSpan={12} label="載入報價單列表…" />
            ) : displayRows.length === 0 ? (
              <ListTableEmptyRow
                colSpan={12}
                message={emptyMessage}
              />
            ) : (
              displayRows.map(({ quote, quoteId, isOlderVersion, versionCount, showExpandControl, expanded }) => {
                const selected = activeId === quote.id;
                const title = quoteDisplayName(quote);
                const code = quoteCode(quote);
                const createdDate = quoteCreatedAt(quote);
                const isLatestExpanded = expanded && showExpandControl;
                const isOldExpanded = expanded && isOlderVersion;
                const reopenedAt =
                  !isOldExpanded && quote.pitching
                    ? pitchingReopenedAt(
                        quote.pitching.enquiry_date,
                        quote.pitching.modified_date,
                        quote.pitching.pitching_stages,
                      )
                    : null;
                const days = isOldExpanded
                  ? null
                  : quoteRemainingDays(
                      quoteCountdownStart(createdDate, quote.pitching),
                    );
                const stage = quote.pitching?.pitching_stages;
                const outcome = isOldExpanded
                  ? 'active'
                  : quoteCountdownOutcome(stage, days);
                const won = outcome === 'won';
                const unsuccessful = outcome === 'unsuccessful';
                const closed =
                  unsuccessful && isClosedPitchingStage(stage);

                const openQuote = () =>
                  onOpenQuote?.(quote.quote_id, {
                    quoteUuid: quote.id,
                    version: quote.version,
                  });

                return (
                  <tr
                    key={quote.id}
                    tabIndex={0}
                    onMouseEnter={() => setActiveId(quote.id)}
                    onFocus={() => setActiveId(quote.id)}
                    onClick={openQuote}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openQuote();
                      }
                    }}
                    className={cn(
                      'cursor-pointer border-b transition-colors last:border-b-0',
                      isOldExpanded
                        ? 'border-border/40 border-l-2 border-l-muted-foreground/25 bg-muted/20'
                        : 'border-border/70',
                      isLatestExpanded && 'border-l-[3px] border-l-primary bg-primary/[0.04]',
                      selected
                        ? isOldExpanded
                          ? 'bg-muted/35'
                          : 'bg-primary/10'
                        : isOldExpanded
                          ? 'hover:bg-muted/30'
                          : 'hover:bg-accent/50',
                    )}
                  >
                    <td
                      className={cn(
                        'whitespace-nowrap font-mono-data text-foreground',
                        isOldExpanded ? 'px-3 py-2 text-[11px] text-muted-foreground/80' : 'px-3 py-3 text-xs',
                      )}
                    >
                      {formatListDate(createdDate)}
                    </td>
                    <td
                      className={cn(
                        'min-w-[220px] max-w-[320px]',
                        isOldExpanded ? 'px-3 py-2' : 'px-3 py-3',
                      )}
                    >
                      <div className="flex items-start gap-1.5">
                        {showExpandControl ? (
                          <button
                            type="button"
                            title={expanded ? '收合版本' : `展開 ${versionCount} 個版本`}
                            aria-label={expanded ? '收合版本' : `展開 ${versionCount} 個版本`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleQuoteVersions(quoteId);
                            }}
                            className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border/60 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            {expanded ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </button>
                        ) : isOldExpanded ? (
                          <>
                            <span className="inline-block w-6 shrink-0" aria-hidden />
                            <span className="inline-block w-6 shrink-0" aria-hidden />
                          </>
                        ) : (
                          <span className="inline-block w-6 shrink-0" aria-hidden />
                        )}
                        <div className="min-w-0">
                          {isOldExpanded ? (
                            <div className="flex items-center gap-2">
                              <span className="shrink-0 rounded border border-border/80 bg-muted/50 px-2 py-0.5 font-body text-[10px] font-semibold text-muted-foreground">
                                舊版
                              </span>
                              <span className="truncate font-mono-data text-[11px] text-muted-foreground/80">
                                {displayQuoteVersion(quote.version)}
                              </span>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-2">
                                <div className="truncate font-body text-sm font-semibold text-primary">
                                  {title}
                                </div>
                                {isLatestExpanded ? (
                                  <span className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 font-body text-[10px] font-semibold text-primary">
                                    最新
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 truncate font-mono-data text-[11px] text-muted-foreground">
                                {quotePitchingCode(quote)}
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap',
                        isOldExpanded ? 'px-3 py-2' : 'px-3 py-3',
                      )}
                    >
                      {isOldExpanded || days == null ? (
                        <span className="font-body text-xs text-muted-foreground/60">
                          —
                        </span>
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
                              ? `提案已成功（${stage}）`
                              : closed
                                ? `提案已結案（${stage}）`
                                : unsuccessful
                                  ? `已超過 ${QUOTE_COUNTDOWN_DAYS} 日，報價不成功`
                                  : reopenedAt
                                    ? `提案已復原，由 ${formatListDate(reopenedAt)} 重新計 ${QUOTE_COUNTDOWN_DAYS} 日`
                                    : `由建立日期起計 ${QUOTE_COUNTDOWN_DAYS} 日`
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
                    <td
                      className={cn(
                        'max-w-[140px] font-body leading-snug',
                        isOldExpanded
                          ? 'px-3 py-2 text-[11px] text-muted-foreground/60'
                          : 'px-3 py-3 text-xs text-foreground',
                      )}
                    >
                      {isOldExpanded ? '—' : quote.pitching?.customer_type || '—'}
                    </td>
                    <td
                      className={cn(
                        'max-w-[180px] font-body leading-snug',
                        isOldExpanded
                          ? 'px-3 py-2 text-[11px] text-muted-foreground/60'
                          : 'px-3 py-3 text-xs text-foreground',
                      )}
                    >
                      {isOldExpanded ? '—' : quoteClientIndustry(quote)}
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap',
                        isOldExpanded ? 'px-3 py-2' : 'px-3 py-3',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-flex rounded-md border px-2 py-0.5 font-body font-medium',
                          quoteStatusBadgeClass(quote.status),
                          isOldExpanded
                            ? 'text-[10px] opacity-75'
                            : 'text-[11px]',
                          isLatestExpanded && 'ring-1 ring-primary/20',
                        )}
                      >
                        {displayQuoteVersion(quote.version)} · {quote.status}
                      </span>
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap font-mono-data',
                        isOldExpanded
                          ? 'px-3 py-2 text-[11px] font-normal text-muted-foreground/85'
                          : 'px-3 py-3 text-xs font-semibold text-foreground',
                      )}
                    >
                      ${formatListMoney(quote.total_amount)}
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap font-mono-data',
                        isOldExpanded
                          ? 'px-3 py-2 text-[11px] text-muted-foreground/75'
                          : 'px-3 py-3 text-xs text-muted-foreground',
                      )}
                    >
                      {quote.cost_price != null
                        ? `$${formatListMoney(quote.cost_price)}`
                        : 'N/A'}
                    </td>
                    <td
                      className={cn(
                        'max-w-[160px] font-body',
                        isOldExpanded
                          ? 'px-3 py-2 text-[11px] text-muted-foreground/75'
                          : 'px-3 py-3 text-xs text-foreground',
                      )}
                    >
                      {isOldExpanded ? (
                        <div>
                          提交:{' '}
                          {quote.submitter
                            ? canonicalStaffName(quote.submitter)
                            : '—'}
                        </div>
                      ) : (
                        <>
                          <div>{staffLabel(quote)}</div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            提交:{' '}
                            {quote.submitter
                              ? canonicalStaffName(quote.submitter)
                              : '—'}
                          </div>
                        </>
                      )}
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap',
                        isOldExpanded ? 'px-3 py-2' : 'px-3 py-3',
                      )}
                    >
                      {isOldExpanded ? (
                        <span className="font-body text-xs text-muted-foreground/60">—</span>
                      ) : (
                        <span
                          className={cn(
                            'inline-flex rounded-md border px-2 py-0.5 font-body text-[11px] font-medium',
                            pitchingStatusBadgeClass(
                              quote.pitching?.pitching_stages,
                            ),
                          )}
                        >
                          {pitchingStatusLabel(quote.pitching?.pitching_stages)}
                        </span>
                      )}
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap',
                        isOldExpanded ? 'px-3 py-2' : 'px-3 py-3',
                      )}
                    >
                      <AsanaLinkButton
                        asanaLink={quote.pitching?.asana_link}
                        label={title}
                        compact={isOldExpanded}
                      />
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap',
                        isOldExpanded ? 'px-2 py-2' : 'px-2 py-3',
                      )}
                    >
                      <div className="flex items-center justify-end gap-1">
                        {canUseQuoteEmail ? (
                          <>
                            <button
                              type="button"
                              title="客戶提交"
                              aria-label={`客戶提交 ${code}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setRequestsTarget(quote);
                              }}
                              className={cn(
                                'flex items-center justify-center rounded-lg border border-transparent text-muted-foreground/70 transition-colors hover:border-primary/30 hover:bg-primary/10 hover:text-primary',
                                isOldExpanded ? 'h-7 w-7' : 'h-8 w-8',
                              )}
                            >
                              <MessageSquare className={isOldExpanded ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
                            </button>
                            <button
                              type="button"
                              title="郵件模板與跟進"
                              aria-label={`郵件模板與跟進 ${code}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEmailTarget(quote);
                              }}
                              className={cn(
                                'flex items-center justify-center rounded-lg border border-transparent text-muted-foreground/70 transition-colors hover:border-primary/30 hover:bg-primary/10 hover:text-primary',
                                isOldExpanded ? 'h-7 w-7' : 'h-8 w-8',
                              )}
                            >
                              <Mail className={isOldExpanded ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          title="複製報價單"
                          aria-label={`複製報價單 ${code}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onCopyQuote?.(quote.id);
                          }}
                          className={cn(
                            'flex items-center justify-center rounded-lg border border-transparent text-muted-foreground/70 transition-colors hover:border-primary/30 hover:bg-primary/10 hover:text-primary',
                            isOldExpanded ? 'h-7 w-7' : 'h-8 w-8',
                          )}
                        >
                          <Copy className={isOldExpanded ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
                        </button>
                        <button
                          type="button"
                          title="刪除報價單"
                          aria-label={`刪除報價單 ${code}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(quote);
                          }}
                          className={cn(
                            'flex items-center justify-center rounded-lg border border-transparent text-muted-foreground/70 transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive',
                            isOldExpanded ? 'h-7 w-7' : 'h-8 w-8',
                          )}
                        >
                          <Trash2 className={isOldExpanded ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </ListTableCard>
      </ListPageShell>

      <Modal
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleteTarget(null);
        }}
        size="md"
        icon={<Trash2 className="h-6 w-6" />}
        title="移入回收桶"
        description={
          <>
            確定要把報價單版本{' '}
            <span className="font-mono-data font-bold text-foreground">
              {deleteTarget ? displayQuoteVersion(deleteTarget.version) : ''}
            </span>
            （{deleteTarget ? quoteCode(deleteTarget) : ''}）移入回收桶嗎？
            <br />
            <span className="mt-2 block text-xs text-muted-foreground">
              「{deleteLabel}」的此版本會從報價一覽隱藏，報價內容仍保留，可在報價回收桶還原。其他版本不受影響。
            </span>
          </>
        }
        footer={
          <>
            <ModalButton
              variant="destructive"
              disabled={isDeleting}
              onClick={() => {
                void handleConfirmDelete();
              }}
            >
              <Trash2 className="h-4 w-4" />
              {isDeleting ? '移入中...' : '移入回收桶'}
            </ModalButton>
            <ModalButton
              variant="ghost"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
            >
              否
            </ModalButton>
          </>
        }
      />

      <QuoteEmailFollowUpModal
        open={Boolean(emailTarget)}
        quote={emailTarget ? {
          id: emailTarget.id,
          quoteId: quoteCode(emailTarget),
          version: emailTarget.version || null,
          clientEmail: emailTarget.project_data?.clientInfo?.email ?? null,
          clientName: emailTarget.project_data?.clientInfo?.name
            ?? emailTarget.project_data?.formData?.clientName
            ?? null,
          clientContactName: emailTarget.project_data?.clientInfo?.contactName
            ?? emailTarget.project_data?.formData?.clientContactName
            ?? null,
          pitchingId: emailTarget.pitching?.id ?? emailTarget.bwf_pitching_id ?? null,
          documentLocale: (emailTarget.project_data as { quoteLocale?: unknown } | null)?.quoteLocale === 'en' ? 'en' : 'zh',
        } : null}
        onOpenChange={(open) => {
          if (!open) setEmailTarget(null);
        }}
      />

      <CustomerQuoteRequestsModal
        open={Boolean(requestsTarget)}
        quote={requestsTarget ? { id: requestsTarget.id, quoteId: quoteCode(requestsTarget) } : null}
        onOpenChange={(open) => {
          if (!open) setRequestsTarget(null);
        }}
      />
    </>
  );
}
