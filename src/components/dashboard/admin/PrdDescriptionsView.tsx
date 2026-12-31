import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  BookOpenText,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  FolderOpen,
  List,
  Search,
} from 'lucide-react';
import { renderMarkdownToHtml } from '@/lib/markdown';
import {
  PRD_DOC_LINK_PREFIX,
  prdDocGroups,
  prdDocs,
  rewritePrdDocLinks,
  slugifyHeading,
  type PrdDoc,
} from '@/lib/prd-docs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { CompactEmptyState } from '@/components/ui/empty-state';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface PrdDescriptionsViewProps {
  onOpenRoute?: (route: string) => void;
}

export function PrdDescriptionsView({ onOpenRoute }: PrdDescriptionsViewProps) {
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<string>('all');
  const [selectedId, setSelectedId] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const g of prdDocGroups) {
      initial[g] = g !== '版本與專題 PRD';
    }
    return initial;
  });
  const contentRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prdDocs.filter((doc) => {
      if (group !== 'all' && doc.group !== group) return false;
      if (!q) return true;
      return [doc.title, doc.slug, doc.path, doc.group, doc.route ?? '', doc.menu ?? '', ...doc.routes]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [group, search]);

  const overviewGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchingDocs = q
      ? prdDocs.filter((doc) =>
          [doc.title, doc.slug, doc.path, doc.group, doc.route ?? '', doc.menu ?? '', ...doc.routes]
            .join(' ')
            .toLowerCase()
            .includes(q),
        )
      : prdDocs;
    return prdDocGroups
      .map((name) => ({
        name,
        count: matchingDocs.filter((doc) => doc.group === name).length,
      }))
      .filter((item) => item.count > 0);
  }, [search]);

  const groupedDocs = useMemo(() => {
    const map = new Map<string, PrdDoc[]>();
    for (const g of prdDocGroups) {
      const items = filtered.filter((d) => d.group === g);
      if (items.length > 0) map.set(g, items);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const selected = useMemo(
    () => prdDocs.find((doc) => doc.id === selectedId) ?? null,
    [selectedId],
  );

  const html = useMemo(
    () =>
      selected
        ? renderMarkdownToHtml(rewritePrdDocLinks(selected.content, selected.path))
        : '',
    [selected],
  );

  const visibleGroupCount = useMemo(
    () => new Set(filtered.map((doc) => doc.group)).size,
    [filtered],
  );

  useEffect(() => {
    const container = contentRef.current;
    if (!container) return;
    container.scrollTop = 0;
    const headingEls = container.querySelectorAll('h2, h3');
    headingEls.forEach((el, idx) => {
      const text = (el.textContent ?? '').trim();
      el.id = slugifyHeading(text) || `section-${idx + 1}`;
    });
  }, [selected?.id, html]);

  const toggleGroup = (name: string) => {
    setExpandedGroups((prev) => ({ ...prev, [name]: !(prev[name] ?? true) }));
  };

  const jumpToHeading = (headingId: string) => {
    const container = contentRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`#${CSS.escape(headingId)}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const openDocFromContentClick = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (!href.startsWith(PRD_DOC_LINK_PREFIX)) return;
    event.preventDefault();
    const docId = decodeURIComponent(href.slice(PRD_DOC_LINK_PREFIX.length));
    if (prdDocs.some((doc) => doc.id === docId)) {
      setSelectedId(docId);
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background text-foreground">
      {/* 固定頁頭 */}
      <header className="shrink-0 border-b border-border bg-card px-4 py-3 md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <BookOpenText className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-foreground md:text-lg">
                產品說明書
              </h1>
              <p className="text-xs text-muted-foreground">
                置頂全站 Sitemap，依模塊收錄 docs/functions/**/*.md 與專題 PRD（已自動過濾【未實現】規劃）
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary">共 {filtered.length} 份文檔</Badge>
            <Badge variant="outline">{visibleGroupCount} 個群組</Badge>
          </div>
        </div>
      </header>

      {/* 主體左右獨立滾動 */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* 左側樹狀導覽 */}
        <aside className="flex min-h-0 flex-col border-b border-border bg-card/50 lg:border-b-0 lg:border-r">
          <div className="shrink-0 space-y-2 border-b border-border p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="搜尋文檔"
                value={search}
                placeholder="搜尋標題、路由或檔名…"
                className="h-9 pl-9 text-sm"
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <Select
              value={group}
              onValueChange={(value) => {
                setGroup(value);
                setSelectedId('');
              }}
            >
              <SelectTrigger className="h-9 w-full text-sm" aria-label="篩選模塊">
                <SelectValue placeholder="選擇模塊" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部模塊（{prdDocs.length}）</SelectItem>
                {prdDocGroups.map((g) => (
                  <SelectItem key={g} value={g}>
                    {g}（{prdDocs.filter((d) => d.group === g).length}）
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="shrink-0 px-3 pt-3">
            <button
              type="button"
              onClick={() => {
                setGroup('all');
                setSelectedId('');
              }}
              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold transition ${
                !selected && group === 'all'
                  ? 'bg-primary/10 text-primary'
                  : 'text-foreground/80 hover:bg-muted/70'
              }`}
            >
              <FolderOpen className="h-4 w-4 shrink-0" />
              模塊總覽
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {groupedDocs.length === 0 ? (
              <CompactEmptyState
                icon={FileText}
                title="找不到符合條件的文檔"
                className="p-6"
              />
            ) : (
              <div className="space-y-1">
                {groupedDocs.map(([groupName, items]) => {
                  const isOpen =
                    search.trim().length > 0 ||
                    group !== 'all' ||
                    (expandedGroups[groupName] ?? true);
                  return (
                    <div key={groupName} className="rounded-lg border border-transparent">
                      <button
                        type="button"
                        onClick={() => toggleGroup(groupName)}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-foreground transition hover:bg-muted/70"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 truncate">
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          )}
                          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" />
                          <span className="truncate">{groupName}</span>
                        </span>
                        <Badge variant="secondary" className="ml-2 shrink-0 px-1.5 py-0 text-[10px]">
                          {items.length}
                        </Badge>
                      </button>

                      {isOpen && (
                        <ul className="ml-3 mt-0.5 space-y-0.5 border-l border-border/80 pl-2">
                          {items.map((doc) => {
                            const active = doc.id === selected?.id;
                            return (
                              <li key={doc.id}>
                                <button
                                  type="button"
                                  onClick={() => setSelectedId(doc.id)}
                                  className={`w-full rounded-md px-2.5 py-2 text-left transition ${
                                    active
                                      ? 'bg-primary/10 font-semibold text-primary'
                                      : 'text-foreground/85 hover:bg-muted/70'
                                  }`}
                                >
                                  <p className="truncate text-xs leading-snug">{doc.title}</p>
                                  {doc.route && (
                                    <p className="mt-0.5 truncate font-mono-data text-[10px] text-muted-foreground">
                                      {doc.route}
                                    </p>
                                  )}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        {/* 右側文檔內容區 */}
        <article className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-background">
          {selected ? (
            <>
              <div className="shrink-0 border-b border-border bg-card px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">{selected.group}</Badge>
                      {selected.date && (
                        <span className="text-[11px] text-muted-foreground">
                          更新：{selected.date}
                        </span>
                      )}
                      {selected.menu && (
                        <Badge variant="outline" className="text-[11px]">
                          {selected.menu}
                        </Badge>
                      )}
                    </div>
                    <h2 className="text-lg font-bold text-foreground md:text-xl">
                      {selected.title}
                    </h2>
                    <p className="mt-1 break-all font-mono-data text-[11px] text-muted-foreground">
                      {selected.path}
                    </p>
                  </div>
                  {selected.route && onOpenRoute && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onOpenRoute(selected.route!)}
                      className="shrink-0 gap-1.5"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      開啟對應頁面
                    </Button>
                  )}
                </div>

                {selected.headings.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
                    <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                      <List className="h-3.5 w-3.5" />
                      章節目錄
                    </span>
                    {selected.headings.slice(0, 12).map((h) => (
                      <Button
                        key={h.id}
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => jumpToHeading(h.id)}
                        className="h-6 rounded-full bg-muted/60 px-2.5 text-[11px] hover:bg-muted"
                      >
                        {h.text}
                      </Button>
                    ))}
                  </div>
                )}
              </div>

              <div
                ref={contentRef}
                onClick={openDocFromContentClick}
                className="prd-markdown min-h-0 flex-1 overflow-y-auto px-5 py-5 text-sm leading-relaxed text-foreground md:px-8 [&_a]:text-primary [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:mt-6 [&_h2]:scroll-mt-4 [&_h2]:text-lg [&_h2]:font-bold [&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:scroll-mt-4 [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_ol]:my-2 [&_p]:my-2 [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-border [&_th]:bg-muted/50 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_ul]:my-2"
                dangerouslySetInnerHTML={{ __html: html }}
              />
            </>
          ) : group !== 'all' ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 md:px-8">
              <div className="mb-1 text-xs text-muted-foreground">模塊入口</div>
              <h2 className="text-xl font-bold tracking-tight text-foreground md:text-2xl">{group}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                從下方清單開啟該模塊的頁面說明。
              </p>
              {filtered.length === 0 ? (
                <CompactEmptyState
                  icon={FileText}
                  title="找不到符合條件的文檔"
                  className="p-6"
                />
              ) : (
                <div className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                  {filtered.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => setSelectedId(doc.id)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-muted/60"
                    >
                      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
                        {doc.title}
                      </span>
                      {doc.routes[0] && (
                        <span className="hidden font-mono-data text-xs text-muted-foreground sm:inline">
                          {doc.routes[0]}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 md:px-8">
              <h2 className="text-2xl font-bold tracking-tight text-foreground">系統設計說明</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                按一級選單瀏覽各模塊規格。點卡片可篩選該組，再從左側或下方清單開啟頁面說明。
              </p>
              {overviewGroups.length === 0 ? (
                <CompactEmptyState
                  icon={FileText}
                  title="沒有符合條件的模塊"
                  className="p-6"
                />
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {overviewGroups.map((item) => (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() => {
                        setGroup(item.name);
                        setSelectedId('');
                      }}
                      className="rounded-xl border border-border bg-card p-4 text-left shadow-sm transition hover:border-primary/40 hover:bg-primary/5"
                    >
                      <div className="text-base font-bold text-foreground">{item.name}</div>
                      <div className="mt-2 text-sm text-muted-foreground">{item.count} 頁</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </article>
      </div>
    </div>
  );
}
