import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, Copy, Flag, ImagePlus, Info, Loader2, Pencil, Plus, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ImageLightbox } from '@/components/ui/image-lightbox';
import { Label } from '@/components/ui/label';
import { LoadingImage } from '@/components/ui/loading-image';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { MultiSelect } from '@/components/ui/multi-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { fetchPmsPitchings } from '@/lib/pmsPitchings';
import { loadQuoteReferenceCandidates } from '@/lib/quoteReferenceIndex';
import {
  enqueueMissingQuoteImages,
  fetchQuoteImageSearchStatus,
  hashQuoteImageFile,
  isLowVisualConfidence,
  matchByStoredVector,
  mergeImageHits,
  MIN_VISUAL_SIMILARITY,
  QuoteImageSearchError,
  searchQuoteReferencesByImage,
  visualPercent,
  type ImageQuoteHit,
  type QuoteImageSearchStatus,
  type QuoteReferenceResult,
} from '@/lib/quoteReferenceImage';
import {
  matchQuoteReferences,
  QUOTE_AMOUNT_BANDS,
  QUOTE_REFERENCE_GRADES,
  type QuoteReferenceCandidate,
  type QuoteReferenceQuery,
  type QuoteReferenceTagTone,
} from '@/lib/quoteReferenceMatch';
import { fetchProductCategoryPairs, uniqueLevel2InOrder, type ProductCategoryPair } from '@/lib/productCategoryOptions';
import { formatListDate, formatListMoney } from '@/lib/listTableUtils';
import { cn } from '@/lib/utils';
import {
  saveQuoteItemStaffRemark,
  type BwfQuoteItemInput,
  type StaffRemarkFlag,
} from '@/lib/bwfQuoteItems';
import { loadQuoteLineItemsForPicker } from '@/lib/quoteCopy';
import { quoteItemLineSubtotal } from '@/lib/quoteItemTotals';

interface QuoteReferenceSetupProps {
  pitchingId: string | null;
  pitchingLabel: string | null;
  initialCustomerType: string;
  estimatedIncome: number | string | null;
  industries: string[];
  industryOptions: string[];
  categoryOptions: string[];
  categoriesLoading: boolean;
  workPeriodOptions: string[];
  excludeQuoteId?: string | null;
  onChangePitching: () => void;
  onCopyQuote: (quoteUuid: string) => Promise<void>;
}

const NONE = '__none__';
const MENU_WIDTH = 'w-[var(--radix-select-trigger-width)] min-w-[var(--radix-select-trigger-width)] max-w-[var(--radix-select-trigger-width)]';
const MULTI_MENU_WIDTH = 'w-[var(--radix-popover-trigger-width)] max-w-[var(--radix-popover-trigger-width)]';

function tagClass(tone: QuoteReferenceTagTone): string {
  if (tone === 'teal') return 'bg-teal-500/10 text-teal-800 dark:text-teal-300';
  if (tone === 'amber') return 'bg-amber-500/10 text-amber-800 dark:text-amber-300';
  return 'bg-muted text-muted-foreground';
}

function matchScoreClass(score: number): string {
  if (score >= 80) return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200';
  if (score >= 60) return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200';
  if (score >= 40) return 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200';
  return 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200';
}

function resultPresentation(row: QuoteReferenceResult) {
  if (row.kind === 'category') {
    const subtitle = `${row.completeGroups}/${row.totalGroups} 組相符`;
    return {
      score: row.score,
      low: false,
      subtitle,
      aria: `匹配度 ${row.score}%，${subtitle}`,
      tooltip: subtitle,
      thumb: null as { url: string; title: string } | null,
    };
  }
  const score = visualPercent(row.visualSimilarity);
  const top = [...row.matchedItems].sort((a, b) => b.similarity - a.similarity)[0];
  const role = top?.role === 'reference' ? '參考圖命中' : '主圖命中';
  const groups = row.categoryMatch ? `${row.categoryMatch.complete}/${row.categoryMatch.total} 組相符` : '';
  return {
    score,
    low: row.lowSimilarity,
    subtitle: groups ? `相似款 · ${groups}` : '相似款',
    aria: `相似度 ${score}%${top ? `，${role}` : ''}`,
    tooltip: `餘弦相似度 ${row.visualSimilarity.toFixed(3)}；只代表外觀接近，不代表同款。`,
    thumb: top ? { url: top.imageUrl, title: `${role} · 相似度 ${score}%` } : null,
  };
}

const RESULT_ROW_HEIGHT = 56;
const ITEM_ROW_HEIGHT = 72;
const FACET_LIMIT = 40;
const JUNK_FACETS = new Set(['可選', '待定', '待確認', '待定色', 'tbc', '如圖', '按圖', '見圖', '圖片', '圖片色', 'as shown', 'n/a', '-', '/', '色卡', '另議']);

interface CategoryFilter {
  id: string;
  level1: string;
  level2: string;
  colors: string[];
  materials: string[];
}

function blankCategoryFilter(id: string): CategoryFilter {
  return { id, level1: '', level2: '', colors: [], materials: [] };
}

function categoryFilterSummary(row: CategoryFilter): string {
  return [row.level1, row.level2].filter(Boolean).join('／') || '未選類別';
}

function facetKey(value: string): string {
  return value.trim().toLocaleLowerCase('zh-Hant');
}

function topFacetValues(counts: Map<string, number> | undefined): string[] {
  if (!counts) return [];
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'))
    .slice(0, FACET_LIMIT)
    .map(([name]) => name);
}

type WorkspacePanel = 'filters' | 'results' | 'details';
type MatchSort = 'score' | 'date' | 'amount';

function money(value: number | null) {
  return value === null ? '—' : `$${formatListMoney(value)}`;
}

function useRowsPerPage(rowHeight: number, maxRows: number, headerHeight = 0) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [pageSize, setPageSize] = useState(1);
  useEffect(() => {
    if (!element) return;
    const update = () => {
      if (element.clientHeight > 0) {
        setPageSize(Math.max(1, Math.min(maxRows, Math.floor((element.clientHeight - headerHeight) / rowHeight))));
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, headerHeight, maxRows, rowHeight]);
  return { ref: setElement, pageSize };
}

function PageControls({ page, pageCount, label, onChange }: {
  page: number;
  pageCount: number;
  label: string;
  onChange: (page: number) => void;
}) {
  return (
    <nav aria-label={label} className="flex h-10 shrink-0 items-center justify-end gap-2 border-t px-2 text-xs text-muted-foreground">
      {pageCount > 1 && (
        <>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`${label}上一頁`} disabled={page === 0} onClick={() => onChange(page - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="tabular-nums" aria-live="polite">{page + 1} / {pageCount}</span>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`${label}下一頁`} disabled={page + 1 >= pageCount} onClick={() => onChange(page + 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </>
      )}
    </nav>
  );
}

function FilterSelect({ field, label, value, onChange, options, placeholder = '不限', disabled = false }: {
  field: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { id: string; label: string; disabled?: boolean }[];
  placeholder?: string;
  disabled?: boolean;
}) {
  const id = `quote-ref-${field}`;
  const selection = options.find((option) => option.id === value)?.label ?? placeholder;
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || NONE} onValueChange={(next) => onChange(next === NONE ? '' : next)} disabled={disabled}>
        <SelectTrigger id={id} title={selection} className="h-9 px-2 text-xs [&>span]:truncate"><SelectValue /></SelectTrigger>
        <SelectContent className={MENU_WIDTH}>
          <SelectItem value={NONE}>{placeholder}</SelectItem>
          {options.map((option) => <SelectItem key={option.id} value={option.id} disabled={option.disabled}>{option.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

function selectOptions(values: readonly string[]) {
  return values.map((value) => ({ id: value, label: value }));
}

function multiSelectOptions(values: string[]) {
  return values.map((value) => ({ value, label: value }));
}

const STAFF_FLAG_CHOICES: { id: StaffRemarkFlag | null; label: string; swatch: string; icon: string }[] = [
  { id: null, label: '灰色', swatch: 'bg-muted-foreground/40', icon: 'text-muted-foreground' },
  { id: 'red', label: '紅色', swatch: 'bg-red-500', icon: 'text-red-500' },
  { id: 'yellow', label: '黃色', swatch: 'bg-amber-400', icon: 'text-amber-500' },
  { id: 'green', label: '綠色', swatch: 'bg-emerald-500', icon: 'text-emerald-500' },
  { id: 'blue', label: '藍色', swatch: 'bg-blue-500', icon: 'text-blue-500' },
  { id: 'purple', label: '紫色', swatch: 'bg-violet-500', icon: 'text-violet-500' },
];

function unitHkdCost(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.ceil(value);
}

function StaffRemarkButton({ quoteUuid, item, onSaved }: {
  quoteUuid: string;
  item: BwfQuoteItemInput;
  onSaved: (patch: { staffRemark?: string; staffRemarkFlag: StaffRemarkFlag | null }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [flag, setFlag] = useState<StaffRemarkFlag | null>(item.staffRemarkFlag ?? null);
  const [note, setNote] = useState(item.staffRemark ?? '');
  const [saving, setSaving] = useState(false);
  const iconClass = STAFF_FLAG_CHOICES.find((choice) => choice.id === (item.staffRemarkFlag ?? null))?.icon ?? 'text-muted-foreground';

  useEffect(() => {
    if (!open) return;
    setFlag(item.staffRemarkFlag ?? null);
    setNote(item.staffRemark ?? '');
  }, [open, item.staffRemark, item.staffRemarkFlag]);

  async function save() {
    if (!item.id || saving) return;
    setSaving(true);
    try {
      await saveQuoteItemStaffRemark({
        quoteUuid,
        itemId: item.id,
        staffRemark: note,
        staffRemarkFlag: flag,
      });
      onSaved({ staffRemark: note.trim() || undefined, staffRemarkFlag: flag });
      setOpen(false);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '請再試一次';
      toast.error('無法儲存備註', { description: message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="備註" disabled={!item.id}>
          <Flag className={cn('h-5 w-5', iconClass)} fill="currentColor" strokeWidth={1.5} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-3 p-3">
        <p className="text-sm font-medium">備註</p>
        <div className="flex items-center gap-1.5" role="radiogroup" aria-label="旗子顏色">
          {STAFF_FLAG_CHOICES.map((choice) => {
            const selected = flag === choice.id;
            return (
              <button
                key={choice.label}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={choice.label}
                className={cn('h-5 w-5 rounded-full ring-offset-background', choice.swatch, selected && 'ring-2 ring-foreground ring-offset-2')}
                onClick={() => setFlag(choice.id)}
              />
            );
          })}
        </div>
        <Textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="備註" rows={3} className="min-h-16 text-sm" />
        <Button type="button" size="sm" className="w-full" disabled={saving || !item.id} onClick={() => void save()}>
          {saving ? '儲存中…' : '確定'}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function QuoteDetails({ match, copying, categoryById, matchedItemIds, onClose, onCopy }: {
  match: QuoteReferenceResult;
  copying: boolean;
  categoryById: Map<string, string>;
  matchedItemIds: Set<string>;
  onClose: () => void;
  onCopy: () => void;
}) {
  const { candidate } = match;
  const imageMode = match.kind === 'image';
  const score = imageMode ? visualPercent(match.visualSimilarity) : match.score;
  const scoreLabel = imageMode ? '相似度' : '匹配度';
  const lowSimilarity = imageMode && match.lowSimilarity;
  const tags = imageMode
    ? (match.categoryMatch && match.categoryMatch.tags.length > 0
      ? match.categoryMatch.tags
      : [{ key: 'similar', label: '相似款', tone: 'slate' as const }])
    : match.tags;
  const scoreTitle = imageMode
    ? `餘弦相似度 ${match.visualSimilarity.toFixed(3)}；只代表外觀接近，不代表同款。`
    : undefined;
  const [items, setItems] = useState<BwfQuoteItemInput[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [offset, setOffset] = useState(0);
  const [preview, setPreview] = useState<{ images: string[]; title: string } | null>(null);
  const { ref, pageSize } = useRowsPerPage(ITEM_ROW_HEIGHT, 12, 28);

  useEffect(() => {
    let active = true;
    void loadQuoteLineItemsForPicker(candidate.id)
      .then((rows) => {
        if (active) setItems(rows.filter((row) => !row.isSectionTitle && !row.isCustomTerm && !row.isDivisionTitle));
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => { active = false; };
  }, [candidate.id, attempt]);

  const itemCount = items?.length ?? candidate.itemCount;
  const pageCount = Math.max(1, Math.ceil(itemCount / pageSize));
  const page = Math.min(Math.floor(offset / pageSize), pageCount - 1);
  const start = page * pageSize;

  return (
    <>
      <div className="shrink-0 border-b px-4 py-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-display text-lg font-bold" title={`${candidate.quoteId} ${candidate.version ?? ''}`}>
              {candidate.quoteId} {candidate.version}
            </h2>
            <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
              {formatListDate(candidate.createdAt)}{candidate.workPeriod && ` · ${candidate.workPeriod}`}
            </p>
          </div>
          <div className={cn('rounded-lg px-2 py-1 text-center', lowSimilarity ? 'bg-muted text-muted-foreground' : matchScoreClass(score))} title={scoreTitle}>
            <div className="text-[11px] font-medium">{scoreLabel}</div>
            <div className="text-lg font-bold leading-tight tabular-nums">{score}%</div>
          </div>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label="關閉報價詳情" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        {candidate.projectName && <p className="mt-1 truncate text-sm font-semibold" title={candidate.projectName}>{candidate.projectName}</p>}
        <dl className="mt-1 space-y-0.5 text-xs text-muted-foreground">
          {candidate.scopes.length > 0 && (
            <div className="flex min-w-0 gap-2">
              <dt className="shrink-0">傢俬類別</dt>
              <dd className="truncate text-foreground" title={candidate.scopes.join('、')}>{candidate.scopes.join('、')}</dd>
            </div>
          )}
          {candidate.customerType && (
            <div className="flex min-w-0 gap-2">
              <dt className="shrink-0">客戶類型</dt>
              <dd className="truncate text-foreground" title={candidate.customerType}>{candidate.customerType}</dd>
            </div>
          )}
          {(candidate.customerName || candidate.industries.length > 0) && (
            <div className="grid grid-cols-2 gap-x-4">
              <div className="flex min-w-0 gap-2">
                {candidate.customerName && (
                  <>
                    <dt className="shrink-0">客戶名稱</dt>
                    <dd className="truncate text-foreground" title={candidate.customerName}>{candidate.customerName}</dd>
                  </>
                )}
              </div>
              <div className="flex min-w-0 gap-2">
                {candidate.industries.length > 0 && (
                  <>
                    <dt className="shrink-0">客戶產業</dt>
                    <dd className="truncate text-foreground" title={candidate.industries.join('、')}>{candidate.industries.join('、')}</dd>
                  </>
                )}
              </div>
            </div>
          )}
        </dl>
      </div>

      <div className="shrink-0 border-b px-4 py-2.5">
        <h3 className="mb-1.5 text-sm font-semibold">匹配條件</h3>
        <div className="flex flex-wrap gap-1">
          {tags.map((tag) => (
            <span key={tag.key} className={cn('rounded-full px-2 py-0.5 text-xs', tagClass(tag.tone))}>{tag.label}</span>
          ))}
        </div>
      </div>

      <section className="flex min-h-0 flex-1 flex-col px-3 pt-2.5" aria-label="報價項目">
        <h3 className="mb-2 px-1 text-sm font-semibold">報價項目 <span className="font-normal text-muted-foreground">（{itemCount} 項）</span></h3>
        <div ref={ref} className="min-h-0 flex-1">
          {loadFailed ? (
            <div className="flex flex-wrap items-center gap-2 px-1 text-sm">
              <p role="alert" className="text-destructive">暫時無法載入項目</p>
              <Button type="button" size="sm" variant="outline" onClick={() => { setLoadFailed(false); setAttempt((current) => current + 1); }}>重試</Button>
            </div>
          ) : items === null ? (
            <p className="px-1 text-sm text-muted-foreground" role="status">載入報價項目…</p>
          ) : items.length === 0 ? (
            <p className="px-1 text-sm text-muted-foreground">沒有可預覽的報價項目。</p>
          ) : (
            <Table className="table-fixed text-xs">
              <TableHeader className="bg-muted">
                <TableRow>
                  <TableHead className="h-7 w-12 px-1"><span className="sr-only">圖片</span></TableHead>
                  <TableHead className="h-7">傢俬項目／規格／廠家</TableHead>
                  <TableHead className="h-7 w-[15%] px-1 text-right">成本(HKD)</TableHead>
                  <TableHead className="h-7 w-[10%] px-1 text-right">數量</TableHead>
                  <TableHead className="h-7 w-[14%] px-1 text-right">小計</TableHead>
                  <TableHead className="h-7 w-16 pl-4 text-center">備註</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.slice(start, start + pageSize).map((item, index) => {
                  const dimensions = [item.dimensionLMm, item.dimensionWMm, item.dimensionHMm].filter(Boolean).join(' × ');
                  const spec = [dimensions && `${dimensions} mm`, item.material, item.color].filter(Boolean).join(' · ');
                  const tagLine = [
                    item.productCategoryId ? categoryById.get(item.productCategoryId) : '',
                    ...(item.colorTags ?? []),
                    ...(item.materialTags ?? []),
                  ].filter(Boolean).join(' · ');
                  const photos = [item.image, item.referenceImage, item.remarksImage].filter((url): url is string => Boolean(url?.trim()));
                  const itemName = item.name || '未命名項目';
                  const unitCost = unitHkdCost(item.hkdCostPrice);
                  const imageHit = Boolean(item.id && matchedItemIds.has(item.id));
                  return (
                    <TableRow key={item.id ?? start + index} className={cn(imageHit && 'bg-primary/5')} style={{ height: ITEM_ROW_HEIGHT }}>
                      <TableCell className={cn('px-1 py-0', imageHit && 'border-l-2 border-l-primary')}>
                        {photos.length > 0 ? (
                          <button type="button" className="block" aria-label={`放大${itemName}圖片`} onClick={() => setPreview({ images: photos, title: itemName })}>
                            <LoadingImage src={photos[0]} alt="" className="h-9 w-9 rounded" />
                          </button>
                        ) : (
                          <span className="block h-9 w-9 rounded bg-muted" />
                        )}
                      </TableCell>
                      <TableCell className="py-0">
                        <div className="flex min-w-0 items-baseline gap-6">
                          <span className="flex min-w-0 items-baseline gap-1">
                            <span className="min-w-0 truncate font-medium" title={item.name}>{itemName}</span>
                            {imageHit && <span className="shrink-0 rounded bg-primary/10 px-1 py-0.5 text-[10px] font-medium text-primary">以圖命中</span>}
                          </span>
                          {item.factoryName && (
                            <span className="max-w-[40%] shrink-0 truncate text-muted-foreground" title={item.factoryName}>{item.factoryName}</span>
                          )}
                        </div>
                        {spec && <div className="truncate text-muted-foreground" title={spec}>{spec}</div>}
                        {tagLine && <div className="truncate text-primary" title={tagLine}>{tagLine}</div>}
                      </TableCell>
                      <TableCell className="truncate px-1 py-0 text-right tabular-nums">{unitCost == null ? '—' : money(unitCost)}</TableCell>
                      <TableCell className="truncate px-1 py-0 text-right tabular-nums" title={`${item.quantity ?? '—'} ${item.unit ?? ''}`}>{item.quantity ?? '—'}</TableCell>
                      <TableCell className="truncate px-1 py-0 text-right tabular-nums" title={item.isOptional ? '選配項目' : money(quoteItemLineSubtotal(item))}>
                        {item.isOptional ? '選配' : money(quoteItemLineSubtotal(item))}
                      </TableCell>
                      <TableCell className="py-0 pl-4 text-center">
                        <StaffRemarkButton
                          quoteUuid={candidate.id}
                          item={item}
                          onSaved={(patch) => {
                            const absolute = start + index;
                            setItems((current) => current?.map((row, rowIndex) => (
                              rowIndex === absolute ? { ...row, ...patch } : row
                            )) ?? current);
                          }}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
        {items && items.length > 0 && <PageControls label="報價項目" page={page} pageCount={pageCount} onChange={(next) => setOffset(next * pageSize)} />}
      </section>
      <ImageLightbox open={preview !== null} onClose={() => setPreview(null)} images={preview?.images ?? []} title={preview?.title} thumbWidth={96} />

      <footer className="shrink-0 space-y-2 border-t px-4 py-3">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">報價總額（HKD）</span>
          <span className="font-semibold tabular-nums">{money(candidate.totalAmount)}</span>
        </div>
        <Button type="button" className="w-full gap-2" disabled={copying} onClick={onCopy}>
          {copying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
          {copying ? '複製中…' : '複製此報價'}
        </Button>
      </footer>
    </>
  );
}

export function QuoteReferenceSetup({
  pitchingId,
  pitchingLabel,
  initialCustomerType,
  estimatedIncome,
  industries,
  industryOptions,
  categoryOptions,
  categoriesLoading,
  workPeriodOptions,
  excludeQuoteId,
  onChangePitching,
  onCopyQuote,
}: QuoteReferenceSetupProps) {
  const categoryFilterSeq = useRef(1);
  const [categoryFilters, setCategoryFilters] = useState<CategoryFilter[]>(() => [blankCategoryFilter('1')]);
  const [activeCategoryId, setActiveCategoryId] = useState('1');
  const [pairs, setPairs] = useState<ProductCategoryPair[]>([]);
  const [amountBandId, setAmountBandId] = useState('');
  const [selectedIndustries, setSelectedIndustries] = useState<string[]>(industries);
  const [industryHard, setIndustryHard] = useState(false);
  const [customerType, setCustomerType] = useState(initialCustomerType.trim());
  const [grade, setGrade] = useState('');
  const [workPeriod, setWorkPeriod] = useState('');
  const [candidates, setCandidates] = useState<QuoteReferenceCandidate[]>([]);
  const [loadingIndex, setLoadingIndex] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [results, setResults] = useState<QuoteReferenceResult[] | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [phase, setPhase] = useState<'idle' | 'compressing' | 'embedding' | 'searching' | 'done' | 'error'>('idle');
  const [imageError, setImageError] = useState<string | null>(null);
  const [lowVisual, setLowVisual] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [imageStatus, setImageStatus] = useState<QuoteImageSearchStatus | null>(null);
  const [enqueuing, setEnqueuing] = useState(false);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [panel, setPanel] = useState<WorkspacePanel>('filters');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sort, setSort] = useState<MatchSort>('score');
  const [offset, setOffset] = useState(0);
  const { ref: resultsRef, pageSize } = useRowsPerPage(RESULT_ROW_HEIGHT, 12);
  const seededIndustries = useRef(industries.length > 0);
  const seededCustomerType = useRef(Boolean(initialCustomerType.trim()));
  const queryRef = useRef<{ hash: string; model: string; vector: number[] } | null>(null);
  const imageAbort = useRef<AbortController | null>(null);
  const searchGeneration = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resumeImage = useRef(false);
  const searchWithFileRef = useRef<(file: File) => Promise<void>>(async () => {});

  useEffect(() => {
    let cancelled = false;
    void fetchProductCategoryPairs().then((rows) => {
      if (!cancelled) setPairs(rows);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (seededIndustries.current || industries.length === 0) return;
    seededIndustries.current = true;
    setSelectedIndustries(industries);
  }, [industries]);

  useEffect(() => {
    const next = initialCustomerType.trim();
    if (!next || seededCustomerType.current) return;
    seededCustomerType.current = true;
    setCustomerType(next);
  }, [initialCustomerType]);

  useEffect(() => {
    if (seededCustomerType.current || !pitchingId) return;
    let cancelled = false;
    void fetchPmsPitchings({ ids: [pitchingId] }).then((rows) => {
      if (cancelled || seededCustomerType.current) return;
      const match = rows.find((row) => row.id === pitchingId);
      const type = match?.customer_type?.trim() || '';
      if (!type) return;
      seededCustomerType.current = true;
      setCustomerType(type);
    });
    return () => {
      cancelled = true;
    };
  }, [pitchingId]);

  useEffect(() => {
    let cancelled = false;
    setLoadingIndex(true);
    setLoadError(null);
    void loadQuoteReferenceCandidates()
      .then((rows) => {
        if (!cancelled) setCandidates(rows);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : '無法載入過往報價');
      })
      .finally(() => {
        if (!cancelled) setLoadingIndex(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchQuoteImageSearchStatus()
      .then((status) => {
        if (!cancelled) setImageStatus(status);
      })
      .catch(() => {
        if (!cancelled) setImageStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!imageFile) {
      setPreviewUrl(null);
      return;
    }
    let cancelled = false;
    let url = '';
    void import('@/lib/imageSearch')
      .then(({ fileToJpeg }) => fileToJpeg(imageFile))
      .then((image) => {
        const blobUrl = URL.createObjectURL(image.blob);
        if (cancelled) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        url = blobUrl;
        setPreviewUrl(url);
      })
      .catch(() => {
        if (cancelled) return;
        url = URL.createObjectURL(imageFile);
        setPreviewUrl(url);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [imageFile]);

  useEffect(() => () => {
    imageAbort.current?.abort();
  }, []);

  const customerTypeOptions = useMemo(() => {
    const values = new Set<string>();
    if (initialCustomerType.trim()) values.add(initialCustomerType.trim());
    if (customerType.trim()) values.add(customerType.trim());
    for (const row of candidates) {
      const type = row.customerType?.trim();
      if (type) values.add(type);
    }
    return [...values].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  }, [candidates, customerType, initialCustomerType]);

  const allIndustries = [...new Set([...industryOptions, ...selectedIndustries])];
  const categoryById = useMemo(() => {
    const names = new Map<string, string>();
    for (const pair of pairs) {
      if (pair.id && pair.level2) names.set(pair.id, pair.level2);
    }
    return names;
  }, [pairs]);

  const facetCounts = useMemo(() => {
    const colors = new Map<string, Map<string, number>>();
    const materials = new Map<string, Map<string, number>>();
    const bump = (groups: Map<string, Map<string, number>>, category: string, value: string) => {
      const name = value.trim();
      if (!name || JUNK_FACETS.has(facetKey(name))) return;
      const key = facetKey(category);
      if (!key) return;
      const counts = groups.get(key) ?? new Map<string, number>();
      counts.set(name, (counts.get(name) ?? 0) + 1);
      groups.set(key, counts);
    };
    for (const row of candidates) {
      for (const trait of row.itemTraits ?? []) {
        for (const color of trait.colors) bump(colors, trait.category, color);
        for (const material of trait.materials) bump(materials, trait.category, material);
      }
    }
    return { colors, materials };
  }, [candidates]);

  const sortedResults = useMemo(() => {
    if (!results || sort === 'score') return results ?? [];
    return [...results].sort((a, b) => sort === 'date'
      ? (b.candidate.createdAt ?? '').localeCompare(a.candidate.createdAt ?? '')
      : (b.candidate.totalAmount ?? -Infinity) - (a.candidate.totalAmount ?? -Infinity));
  }, [results, sort]);
  const pageCount = Math.max(1, Math.ceil(sortedResults.length / pageSize));
  const page = Math.min(Math.floor(offset / pageSize), pageCount - 1);
  const activeMatch = sortedResults.find((row) => row.candidate.id === activeId);
  const showingImage = Boolean(imageFile && results && (results.length === 0 || results[0]?.kind === 'image'));
  const matchedItemIds = activeMatch?.kind === 'image'
    ? new Set(activeMatch.matchedItems.map((item) => item.itemId))
    : new Set<string>();
  const resultGrid = showingImage
    ? 'grid-cols-[2.5rem_minmax(0,1.4fr)_minmax(0,.75fr)_minmax(0,.75fr)_3.25rem] sm:grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,.7fr)_minmax(0,.75fr)_3.25rem]'
    : 'grid-cols-[minmax(0,1.5fr)_minmax(0,.85fr)_minmax(0,.85fr)_3.25rem] sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1.25fr)_minmax(0,.7fr)_minmax(0,.8fr)_3.25rem]';
  const emptyCopy = lowVisual
    ? '沒有足夠接近的圖片'
    : imageError
      ? imageError
      : results
        ? '沒有相符的報價，請調整篩選條件後再搜尋。'
        : imageStatus?.enabled ? '上傳圖片或選擇類別後搜尋。' : '選擇傢俬類別後搜尋。';

  const budgetText = (() => {
    if (estimatedIncome == null || estimatedIncome === '') return null;
    const formatted = formatListMoney(estimatedIncome);
    return formatted === 'N/A' ? null : formatted;
  })();

  const imageEnabled = imageStatus?.enabled === true;
  const imageBusy = phase === 'compressing' || phase === 'embedding' || phase === 'searching';
  const canMatch = (categoryFilters.some((row) => row.level1.trim()) || (imageEnabled && imageFile !== null))
    && !loadingIndex && !loadError && !imageBusy;
  const activeCategoryIndex = Math.max(0, categoryFilters.findIndex(({ id }) => id === activeCategoryId));
  const activeCategory = categoryFilters[activeCategoryIndex];
  const adjacentCategoryIndex = activeCategoryIndex + 1 < categoryFilters.length ? activeCategoryIndex + 1 : activeCategoryIndex - 1;
  const adjacentCategory = categoryFilters[adjacentCategoryIndex];
  const level2Options = uniqueLevel2InOrder(pairs, activeCategory.level1).map((level2) => {
    const disabled = isClassificationUsed(activeCategory.id, activeCategory.level1, level2);
    return { id: level2, label: disabled ? `${level2}（其他組已選）` : level2, disabled };
  });
  const activeFacetKey = facetKey(activeCategory.level2);
  const colorOptions = topFacetValues(facetCounts.colors.get(activeFacetKey));
  const materialOptions = topFacetValues(facetCounts.materials.get(activeFacetKey));

  function updateCategoryFilter(id: string, patch: Partial<CategoryFilter>) {
    setCategoryFilters((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function isClassificationUsed(groupId: string, level1: string, level2: string) {
    return Boolean(level2) && categoryFilters.some((row) =>
      row.id !== groupId && row.level1 === level1 && row.level2 === level2,
    );
  }

  function changeLevel1(row: CategoryFilter, level1: string) {
    const level2s = uniqueLevel2InOrder(pairs, level1);
    const canKeepLevel2 = level2s.includes(row.level2) && !isClassificationUsed(row.id, level1, row.level2);
    const level2 = canKeepLevel2 ? row.level2 : '';
    updateCategoryFilter(row.id, {
      level1,
      level2,
      colors: level2 ? row.colors : [],
      materials: level2 ? row.materials : [],
    });
  }

  function changeLevel2(row: CategoryFilter, level2: string) {
    if (isClassificationUsed(row.id, row.level1, level2)) return;
    updateCategoryFilter(row.id, {
      level2,
      colors: level2 ? row.colors : [],
      materials: level2 ? row.materials : [],
    });
  }

  function addCategoryFilter() {
    categoryFilterSeq.current += 1;
    const id = String(categoryFilterSeq.current);
    setCategoryFilters((current) => [...current, blankCategoryFilter(id)]);
    setActiveCategoryId(id);
  }

  function removeActiveCategoryFilter() {
    if (!adjacentCategory) return;
    setCategoryFilters((current) => current.filter(({ id }) => id !== activeCategory.id));
    setActiveCategoryId(adjacentCategory.id);
  }

  function buildQuery(): QuoteReferenceQuery {
    return {
      furnitureGroups: categoryFilters.map((row) => ({
        scope: row.level1,
        classification: row.level2,
        colors: row.colors,
        materials: row.materials,
      })),
      amountBandId,
      sizeBandId: null,
      industries: selectedIndustries,
      industryHard,
      customerType: customerType || null,
      grade: grade || null,
      workPeriod: workPeriod || null,
      excludeQuoteId,
    };
  }

  function publishImageHits(hits: ImageQuoteHit[], referenceQuery: QuoteReferenceQuery) {
    const low = isLowVisualConfidence(hits.map((item) => item.similarity));
    const merged = mergeImageHits(candidates, hits, referenceQuery, { minSimilarity: MIN_VISUAL_SIMILARITY });
    const next = merged.map((row) => ({ kind: 'image' as const, lowSimilarity: low, ...row }));
    setLowVisual(low);
    setResults(next);
    setOffset(0);
    setSort('score');
    setActiveId(next[0]?.candidate.id ?? null);
    setPanel('results');
  }

  function resetImageState() {
    searchGeneration.current += 1;
    imageAbort.current?.abort();
    resumeImage.current = false;
    queryRef.current = null;
    setImageFile(null);
    setPhase('idle');
    setImageError(null);
    setLowVisual(false);
  }

  async function refreshImageStatus() {
    try {
      setImageStatus(await fetchQuoteImageSearchStatus());
    } catch {
      // Keep the progress already on screen.
    }
  }

  async function searchWithFile(file: File) {
    if (!imageEnabled) return;
    if (loadingIndex) {
      resumeImage.current = true;
      setImageFile(file);
      setImageError('過往報價載入完成後會自動搜尋');
      return;
    }
    const generation = ++searchGeneration.current;
    imageAbort.current?.abort();
    const controller = new AbortController();
    imageAbort.current = controller;
    setImageFile(file);
    setImageError(null);
    setLowVisual(false);
    let hash = '';
    try {
      hash = await hashQuoteImageFile(file);
      if (generation !== searchGeneration.current || controller.signal.aborted) return;
      const stored = queryRef.current;
      if (stored?.hash === hash && stored.vector.length === 1536) {
        setPhase('searching');
        const hits = await matchByStoredVector(stored.vector);
        if (generation !== searchGeneration.current || controller.signal.aborted) return;
        publishImageHits(hits, buildQuery());
        setPhase('done');
        return;
      }
      const outcome = await searchQuoteReferencesByImage(file, {
        signal: controller.signal,
        onPhase: (next) => {
          if (generation === searchGeneration.current) setPhase(next);
        },
      });
      if (generation !== searchGeneration.current || controller.signal.aborted) return;
      queryRef.current = { hash: outcome.queryHash, model: outcome.model, vector: outcome.queryVector };
      publishImageHits(outcome.hits, buildQuery());
      setPhase('done');
      void refreshImageStatus();
    } catch (error: unknown) {
      if (generation !== searchGeneration.current || controller.signal.aborted) return;
      if (error instanceof QuoteImageSearchError && error.code === 'cancelled') return;
      const searchError = error instanceof QuoteImageSearchError ? error : null;
      if (hash && searchError?.queryVector) {
        queryRef.current = {
          hash,
          model: searchError.model ?? 'gemini-embedding-2@1536',
          vector: searchError.queryVector,
        };
      }
      const message = searchError?.message ?? '以圖搜尋失敗，請再試一次';
      setPhase('error');
      setImageError(message);
      setResults([]);
      setLowVisual(false);
      setActiveId(null);
      toast.error(message);
    }
  }
  searchWithFileRef.current = searchWithFile;

  function chooseImageFile(file: File | undefined) {
    if (!file) return;
    const allowed = /^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);
    if (!allowed) {
      setImageError('只支援 JPG、PNG、WebP');
      toast.error('只支援 JPG、PNG、WebP');
      return;
    }
    void searchWithFile(file);
  }

  function handleImageDragOver(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDragActive(true);
  }

  function handleImageDragLeave(event: DragEvent<HTMLElement>) {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setDragActive(false);
  }

  function handleImageDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragActive(false);
    chooseImageFile(event.dataTransfer.files?.[0]);
  }

  async function runMatch() {
    if (!canMatch) return;
    if (imageEnabled && imageFile) {
      await searchWithFile(imageFile);
      return;
    }
    const matches = matchQuoteReferences(candidates, buildQuery());
    setLowVisual(false);
    const next = matches.map((match) => ({ kind: 'category' as const, ...match }));
    setResults(next);
    setOffset(0);
    setSort('score');
    setActiveId(next[0]?.candidate.id ?? null);
    setPanel('results');
  }

  function clearImage() {
    resetImageState();
    setResults(null);
    setActiveId(null);
    setOffset(0);
    setSort('score');
    setPanel('filters');
  }

  function clearFilters() {
    seededIndustries.current = true;
    seededCustomerType.current = true;
    categoryFilterSeq.current = 1;
    setCategoryFilters([blankCategoryFilter('1')]);
    setActiveCategoryId('1');
    setAmountBandId('');
    setSelectedIndustries([]);
    setIndustryHard(false);
    setCustomerType('');
    setGrade('');
    setWorkPeriod('');
    resetImageState();
    setResults(null);
    setActiveId(null);
    setOffset(0);
    setSort('score');
    setPanel('filters');
  }

  async function rebuildImageIndex() {
    setEnqueuing(true);
    try {
      const added = await enqueueMissingQuoteImages();
      toast.success(`已排入 ${added} 張，約 1 分鐘後完成`);
      await refreshImageStatus();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '請再試一次';
      toast.error('無法補建索引', { description: message });
    } finally {
      setEnqueuing(false);
    }
  }

  useEffect(() => {
    if (loadingIndex || !imageFile || !resumeImage.current) return;
    resumeImage.current = false;
    void searchWithFileRef.current(imageFile);
  }, [loadingIndex, imageFile, candidates]);

  useEffect(() => {
    if (!imageEnabled) return;
    function onPaste(event: ClipboardEvent) {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      if (target instanceof HTMLElement && target.isContentEditable) return;
      const file = Array.from(event.clipboardData?.files ?? []).find((item) => (
        /^image\/(jpeg|png|webp)$/.test(item.type) || /\.(jpe?g|png|webp)$/i.test(item.name)
      ));
      if (!file) return;
      event.preventDefault();
      void searchWithFileRef.current(file);
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [imageEnabled]);

  async function copyQuote(quoteUuid: string) {
    setCopyingId(quoteUuid);
    try {
      await onCopyQuote(quoteUuid);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '請再試一次';
      toast.error('無法複製報價', { description: message });
    } finally {
      setCopyingId(null);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-hidden bg-muted/30 px-3 py-2 text-foreground sm:gap-3 sm:px-4">
      <header className="flex shrink-0 items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="sr-only">報價參考分析</h1>
          <p className="truncate text-sm font-medium" title={pitchingLabel ?? undefined}>
            {pitchingLabel ? `複製到 ${pitchingLabel}` : '複製到已綁定的 Pitching 或項目'}
          </p>
          {budgetText && <p className="text-xs text-muted-foreground">預計收入 ${budgetText}</p>}
        </div>
        <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={copyingId !== null} onClick={onChangePitching}>重選 Pitching</Button>
      </header>

      <nav className="flex shrink-0 gap-1 rounded-lg border bg-card p-1 xl:hidden" aria-label="報價參考區域">
        {([
          ['filters', '篩選'],
          ['results', '相符報價'],
          ['details', '報價詳情'],
        ] as const).map(([key, label]) => (
          <Button
            key={key}
            type="button"
            className="h-8 flex-1"
            size="sm"
            variant={panel === key ? 'secondary' : 'ghost'}
            aria-pressed={panel === key}
            disabled={key === 'details' && !activeMatch}
            onClick={() => setPanel(key)}
          >
            {label}
          </Button>
        ))}
      </nav>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-[clamp(12.6rem,15.6vw,19.2rem)_minmax(clamp(8.4rem,10.4vw,12.8rem),0.95fr)_minmax(0,1.45fr)] 2xl:gap-4">
        <section className={cn('min-h-0 min-w-0 flex-col rounded-xl border bg-card xl:flex', panel === 'filters' ? 'flex' : 'hidden')} aria-labelledby="quote-ref-filters">
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-2 2xl:px-4">
            <h2 id="quote-ref-filters" className="text-base font-semibold">篩選條件</h2>
            <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-primary" onClick={clearFilters}>清除全部</Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 2xl:px-4">
            <div className="grid grid-cols-2 gap-3">
              {imageEnabled && (
                <div className="col-span-full">
                  <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
                    <ImagePlus className="size-3.5 text-primary" aria-hidden="true" />
                    以圖搜尋
                  </h3>
                  <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">上傳圖片，找出外觀相近的報價</p>

                  {!imageFile ? (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      onDragOver={handleImageDragOver}
                      onDragLeave={handleImageDragLeave}
                      onDrop={handleImageDrop}
                      className={cn(
                        'mt-2 flex w-full items-center gap-2.5 rounded-lg border border-dashed px-2.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                        dragActive ? 'border-primary bg-primary/10' : 'border-border bg-muted/30 hover:border-primary/50 hover:bg-primary/5',
                      )}
                    >
                      <span className="grid size-[34px] shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                        <ImagePlus className="size-[18px]" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[13px] font-medium leading-tight text-primary">選擇圖片</span>
                        <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                          {dragActive ? '放開即可開始搜尋' : '或拖入、貼上圖片'}
                        </span>
                      </span>
                    </button>
                  ) : (
                    <div
                      className={cn(
                        'mt-2 rounded-lg border border-dashed px-2.5 py-2 transition-colors',
                        dragActive ? 'border-primary bg-primary/10' : 'border-border bg-muted/30',
                      )}
                      onDragOver={handleImageDragOver}
                      onDragLeave={handleImageDragLeave}
                      onDrop={handleImageDrop}
                    >
                      <div className="flex items-center gap-2.5">
                        {previewUrl ? (
                          <LoadingImage src={previewUrl} alt="" className="size-10 shrink-0 rounded-md border" />
                        ) : (
                          <span className="size-10 shrink-0 rounded-md border bg-muted" aria-hidden="true" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <p className="min-w-0 flex-1 truncate text-xs font-medium" title={imageFile.name}>{imageFile.name}</p>
                            <Button type="button" size="icon" variant="ghost" className="size-6 shrink-0 text-muted-foreground hover:text-destructive" aria-label="移除圖片" onClick={clearImage}>
                              <X className="size-3.5" />
                            </Button>
                          </div>
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] leading-4 text-muted-foreground" aria-live="polite">
                            {imageBusy && <Loader2 className="size-3 shrink-0 animate-spin text-primary" aria-hidden="true" />}
                            {imageBusy
                              ? (phase === 'compressing' ? '正在處理圖片…' : phase === 'searching' ? '正在搜尋…' : '正在分析圖片…')
                              : phase === 'done' && results ? `找到 ${results.length} 份相似報價` : '已選圖片'}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    className="sr-only"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    onChange={(event) => {
                      chooseImageFile(event.target.files?.[0]);
                      event.target.value = '';
                    }}
                  />

                  {imageError && (
                    <p role="alert" className="mt-1.5 flex items-start gap-1 text-[11px] leading-4 text-destructive">
                      <AlertCircle className="mt-px size-3 shrink-0" aria-hidden="true" />
                      {imageError}
                    </p>
                  )}

                  {imageStatus?.canManage && imageStatus.ready < imageStatus.total && (
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
                      <span>圖片索引 {imageStatus.ready.toLocaleString('zh-Hant')} / {imageStatus.total.toLocaleString('zh-Hant')}</span>
                      <button
                        type="button"
                        className="-my-1 shrink-0 py-1 font-medium text-primary hover:underline disabled:opacity-50"
                        disabled={enqueuing}
                        aria-label="補建圖片索引"
                        onClick={() => void rebuildImageIndex()}
                      >
                        {enqueuing ? '排入中…' : '補建'}
                      </button>
                    </div>
                  )}
                </div>
              )}
              <div className="col-span-full min-w-0 space-y-4 border-b pb-3">
                <div className="space-y-2">
                  <Label htmlFor="quote-ref-group">搜尋組別</Label>
                  <div className="flex items-center gap-2">
                    <Select value={activeCategory.id} onValueChange={setActiveCategoryId}>
                      <SelectTrigger id="quote-ref-group" className="h-10 min-w-0 flex-1 gap-2 text-left [&>span]:truncate [&>svg]:shrink-0">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className={MENU_WIDTH}>
                        {categoryFilters.map((row, index) => (
                          <SelectItem key={row.id} value={row.id}>第 {index + 1} 組 · {categoryFilterSummary(row)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      variant="outline"
                      className="size-10 shrink-0 p-0 hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
                      aria-label="新增組別"
                      title="新增組別"
                      onClick={addCategoryFilter}
                    >
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                <div className="flex min-h-9 min-w-0 items-center justify-between gap-2 rounded-md bg-primary/10 px-2">
                  <h3 id="quote-ref-active-group" className="shrink-0 whitespace-nowrap text-xs font-semibold text-primary sm:text-sm">
                    目前編輯 · 第 {activeCategoryIndex + 1} 組
                  </h3>
                  <div className="flex min-w-0 items-center justify-end gap-1.5 text-xs text-muted-foreground">
                    <span className="shrink-0">共 {categoryFilters.length} 組條件</span>
                    {adjacentCategory && (
                      <>
                        <span className="min-w-0 truncate border-l pl-2" title={categoryFilterSummary(adjacentCategory)}>
                          第 {adjacentCategoryIndex + 1} 組：{categoryFilterSummary(adjacentCategory)}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 shrink-0 gap-1 px-1 text-primary hover:text-primary [&_svg]:size-3.5"
                          aria-label={`編輯第 ${adjacentCategoryIndex + 1} 組`}
                          onClick={() => setActiveCategoryId(adjacentCategory.id)}
                        >
                          <Pencil aria-hidden="true" />
                          編輯
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                <div key={activeCategory.id} className="min-w-0 space-y-3" role="group" aria-labelledby="quote-ref-active-group">
                  <div className="grid grid-cols-2 gap-3">
                    <FilterSelect
                      field={`category-${activeCategory.id}`}
                      label="傢俬類別"
                      value={activeCategory.level1}
                      onChange={(level1) => changeLevel1(activeCategory, level1)}
                      options={selectOptions(categoryOptions)}
                      placeholder={categoriesLoading ? '載入類別…' : '請選擇'}
                      disabled={categoriesLoading}
                    />
                    <FilterSelect
                      field={`class-${activeCategory.id}`}
                      label="分類"
                      value={activeCategory.level2}
                      onChange={(level2) => changeLevel2(activeCategory, level2)}
                      options={level2Options}
                      placeholder={!activeCategory.level1 ? '先選類別' : level2Options.length === 0 ? '沒有細分類' : '不限'}
                      disabled={!activeCategory.level1 || level2Options.length === 0}
                    />
                  </div>
                  {activeCategory.level2 && (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="min-w-0 space-y-1">
                        <Label>顏色</Label>
                        {colorOptions.length > 0 ? (
                          <MultiSelect compact menuClassName={MULTI_MENU_WIDTH} label={`${activeCategory.level2}顏色`} options={multiSelectOptions(colorOptions)} value={activeCategory.colors} onValueChange={(colors) => updateCategoryFilter(activeCategory.id, { colors })} placeholder="不限" />
                        ) : (
                          <p className="flex h-9 items-center text-xs text-muted-foreground">不限</p>
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <Label>材質</Label>
                        {materialOptions.length > 0 ? (
                          <MultiSelect compact menuClassName={MULTI_MENU_WIDTH} label={`${activeCategory.level2}材質`} options={multiSelectOptions(materialOptions)} value={activeCategory.materials} onValueChange={(materials) => updateCategoryFilter(activeCategory.id, { materials })} placeholder="不限" />
                        ) : (
                          <p className="flex h-9 items-center text-xs text-muted-foreground">不限</p>
                        )}
                      </div>
                    </div>
                  )}
                  <div className="flex min-h-9 items-center justify-between gap-2 border-t pt-2">
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Info className="size-3.5 shrink-0" aria-hidden="true" />
                      各組條件獨立設定
                    </span>
                    {adjacentCategory && (
                      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={removeActiveCategoryFilter}>
                        移除此組
                      </Button>
                    )}
                  </div>
                </div>
              </div>
              <FilterSelect field="amount" label="金額區間" value={amountBandId} onChange={setAmountBandId} options={QUOTE_AMOUNT_BANDS} />
              <FilterSelect field="grade" label="傢俬級別" value={grade} onChange={setGrade} options={selectOptions(QUOTE_REFERENCE_GRADES)} />
              <FilterSelect field="period" label="工期" value={workPeriod} onChange={setWorkPeriod} options={selectOptions(workPeriodOptions)} />
              <FilterSelect field="customer-type" label="客戶類型" value={customerType} onChange={setCustomerType} options={selectOptions(customerTypeOptions)} />
              <div className="col-span-full space-y-1 border-t pt-2">
                <Label>客戶產業</Label>
                <MultiSelect compact menuClassName={MULTI_MENU_WIDTH} label="客戶產業" options={multiSelectOptions(allIndustries)} value={selectedIndustries} onValueChange={setSelectedIndustries} placeholder="不限" />
                <label className="flex min-h-7 items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox checked={industryHard} onCheckedChange={(checked) => setIndustryHard(checked === true)} />
                  只看相同產業
                </label>
              </div>
            </div>
          </div>
          <div className="shrink-0 space-y-1.5 border-t p-3 2xl:px-4">
            {loadError && <p role="alert" className="text-xs text-destructive">{loadError}</p>}
            <Button type="button" className="w-full gap-2" disabled={!canMatch || copyingId !== null} onClick={() => void runMatch()}>
              {loadingIndex || imageBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              {loadingIndex ? '載入過往報價…' : imageBusy ? (phase === 'compressing' ? '正在處理圖片…' : phase === 'searching' ? '正在搜尋…' : '正在分析圖片…') : imageFile ? '重新搜尋' : '搜尋相符報價'}
            </Button>
          </div>
        </section>

        <section className={cn('min-h-0 min-w-0 flex-col rounded-xl border bg-card xl:flex', panel === 'results' ? 'flex' : 'hidden')} aria-labelledby="quote-ref-results">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 p-3">
            <h2 id="quote-ref-results" className="text-base font-semibold">
              相符報價 {results && <span className="ml-1 tabular-nums text-muted-foreground" aria-live="polite">{results.length}</span>}
            </h2>
            <Select value={sort} disabled={sortedResults.length === 0} onValueChange={(next: MatchSort) => { setSort(next); setOffset(0); }}>
              <SelectTrigger className="h-8 w-auto gap-2 text-xs" aria-label="報價排序"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="score">{showingImage ? '相似度由高至低' : '匹配度由高至低'}</SelectItem>
                <SelectItem value="date">日期由新至舊</SelectItem>
                <SelectItem value="amount">金額由高至低</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {lowVisual && sortedResults.length > 0 && (
            <p className="border-b px-3 py-2 text-xs text-muted-foreground" role="status">沒有足夠接近的圖片，以下僅供參考</p>
          )}
          <div className={cn('grid shrink-0 gap-2 border-y bg-muted px-3 py-2 text-xs font-medium text-muted-foreground', resultGrid)}>
            {showingImage && <span aria-hidden="true" />}
            <span>報價編號</span>
            <span className="hidden sm:block">項目資料</span>
            <span className="text-right">成本(HKD)</span>
            <span className="text-right">金額 (HKD)</span>
            <span className="text-center">{showingImage ? '相似度' : '匹配度'}</span>
          </div>
          <div ref={resultsRef} className="min-h-0 flex-1">
            {sortedResults.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">{emptyCopy}</p>
            ) : (
              <ul aria-label="相符報價列表">
                {sortedResults.slice(page * pageSize, (page + 1) * pageSize).map((row) => {
                  const { candidate } = row;
                  const view = resultPresentation(row);
                  const quoteCode = `${candidate.quoteId} ${candidate.version ?? ''}`.trim();
                  const project = candidate.projectName || candidate.scopes.join('、') || '未記錄項目資料';
                  return (
                    <li key={candidate.id}>
                      <Button
                        type="button"
                        variant="ghost"
                        style={{ height: RESULT_ROW_HEIGHT }}
                        className={cn(
                          'grid w-full gap-2 rounded-none border-b px-3 text-left font-normal focus-visible:ring-inset',
                          resultGrid,
                          activeId === candidate.id && 'bg-primary/10 text-foreground hover:bg-primary/15',
                        )}
                        aria-label={`查看 ${quoteCode} 報價詳情，${view.aria}`}
                        aria-pressed={activeId === candidate.id}
                        onClick={() => { setActiveId(candidate.id); setPanel('details'); }}
                      >
                        {showingImage && (
                          view.thumb ? (
                            <span title={view.thumb.title} className="block">
                              <LoadingImage src={view.thumb.url} alt="" className="h-10 w-10 rounded" />
                            </span>
                          ) : <span className="block h-10 w-10 rounded bg-muted" />
                        )}
                        <span className="block min-w-0">
                          <span className="block truncate text-xs font-semibold tabular-nums sm:text-sm" title={candidate.quoteId}>{candidate.quoteId}</span>
                          <span className="block truncate text-xs text-muted-foreground" title={project}>
                            {candidate.version}<span className="sm:hidden">{candidate.version ? ' · ' : ''}{project}</span>
                          </span>
                        </span>
                        <span className="hidden min-w-0 sm:block">
                          <span className="block truncate text-xs font-medium" title={project}>{project}</span>
                          <span className="block truncate text-xs tabular-nums text-muted-foreground">{formatListDate(candidate.createdAt)} · {candidate.itemCount} 項</span>
                        </span>
                        <span className="truncate text-right text-xs font-medium tabular-nums">{money(candidate.totalHkdCost)}</span>
                        <span className="truncate text-right text-xs font-medium tabular-nums" title={money(candidate.totalAmount)}>{money(candidate.totalAmount)}</span>
                        <span className="grid justify-items-center gap-0.5 tabular-nums" title={view.tooltip}>
                          <span className={cn('rounded-full px-1.5 py-0.5 text-xs font-semibold', view.low ? 'bg-muted text-muted-foreground' : matchScoreClass(view.score))}>{view.score}%</span>
                          <span className="text-[11px] leading-tight text-muted-foreground">{view.subtitle}</span>
                        </span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <PageControls label="相符報價" page={page} pageCount={pageCount} onChange={(next) => setOffset(next * pageSize)} />
        </section>

        <aside className={cn('min-h-0 min-w-0 flex-col rounded-xl border bg-card xl:flex', panel === 'details' ? 'flex' : 'hidden')} aria-label="報價詳情">
          {activeMatch ? (
            <QuoteDetails
              key={`${activeMatch.kind}:${activeMatch.candidate.id}`}
              match={activeMatch}
              copying={copyingId !== null}
              categoryById={categoryById}
              matchedItemIds={matchedItemIds}
              onClose={() => { setActiveId(null); setPanel('results'); }}
              onCopy={() => void copyQuote(activeMatch.candidate.id)}
            />
          ) : (
            <div className="p-4">
              <h2 className="text-base font-semibold">報價詳情</h2>
              <p className="mt-2 text-sm text-muted-foreground">選擇一張相符報價，查看項目及匹配條件。</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
