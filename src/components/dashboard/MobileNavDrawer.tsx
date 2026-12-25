import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronDown, LogOut, Moon, Sun, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { type PrimarySection, type ViewType } from '@/types/product';
import { FdsLogo } from '@/components/brand/FdsLogo';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { inkEase } from '@/components/motion/NavInk';
import { countTrashedQuotes, subscribeTrashedQuotes } from '@/lib/quoteTrash';
import {
  NAV_CONFIG,
  filterNavChildren,
  navChildVisible,
  navItemIsActive,
  type SecondaryItem,
} from './navConfig';

interface MobileNavDrawerProps {
  activeSection: PrimarySection;
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
  isDarkMode: boolean;
  onToggleDarkMode: () => void;
  isAdmin?: boolean;
  quoteShareGuest?: boolean;
  pm?: boolean;
  profileRole?: string | null;
  clientOnly?: boolean;
  hiddenSections?: PrimarySection[];
  onClose: () => void;
  opensProductionPms?: boolean;
  onOpenPms?: () => void;
  openingPms?: boolean;
  staffName?: string | null;
  userEmail?: string | null;
  onSignOut?: () => void;
}

function useTrashCount(enabled: boolean): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () => {
      void countTrashedQuotes()
        .then((next) => {
          if (!cancelled) setCount(next);
        })
        .catch(() => {
          if (!cancelled) setCount(0);
        });
    };
    load();
    const unsubscribe = subscribeTrashedQuotes(load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [enabled]);

  return enabled ? count : 0;
}

export function MobileNavDrawer({
  activeSection,
  currentView,
  onViewChange,
  isDarkMode,
  onToggleDarkMode,
  isAdmin = false,
  quoteShareGuest = false,
  pm = false,
  profileRole = null,
  clientOnly = false,
  hiddenSections = [],
  onClose,
  opensProductionPms = false,
  onOpenPms,
  openingPms = false,
  staffName,
  userEmail,
  onSignOut,
}: MobileNavDrawerProps) {
  const reduceMotion = useReducedMotion();
  const role = (profileRole ?? '').toLowerCase();
  const [expandedSection, setExpandedSection] = useState<PrimarySection | null>(activeSection);

  useEffect(() => {
    setExpandedSection(activeSection);
  }, [activeSection]);

  const visibleSections = NAV_CONFIG.filter((p) => {
    if (hiddenSections.includes(p.id)) return false;
    if (clientOnly && p.id !== 'customers') return false;
    if (p.visibleTo && p.visibleTo.length > 0) {
      return p.visibleTo.some((item) => item.toLowerCase() === role);
    }
    return true;
  });

  const hasTrashItem = visibleSections.some((section) =>
    section.children.some(
      (child) =>
        child.pinned &&
        !child.hidden &&
        child.view === 'fds2-quote-trash' &&
        navChildVisible(child, isAdmin, profileRole),
    ),
  );
  const trashCount = useTrashCount(hasTrashItem);

  const renderBadge = (count: number | undefined, active: boolean) => {
    if (count == null || count <= 0) return null;
    const badgeText = count > 99 ? '99+' : String(count);
    return (
      <span
        className={cn(
          'ml-auto min-w-5 rounded-full px-1.5 text-center font-mono-data text-[10px] font-semibold leading-4',
          active
            ? 'bg-shell-primary-foreground text-shell-primary'
            : 'bg-shell-primary text-shell-primary-foreground',
        )}
      >
        {badgeText}
      </span>
    );
  };

  const renderChildItem = (item: SecondaryItem, count?: number) => {
    const Icon = item.icon;
    const isActive = navItemIsActive(item.view, currentView);
    return (
      <button
        key={item.view}
        type="button"
        onClick={() => {
          onViewChange(item.view);
          onClose();
        }}
        className={cn(
          'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] font-medium transition-colors duration-150',
          isActive
            ? 'bg-shell-primary text-shell-primary-foreground shadow-sm'
            : 'text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground',
        )}
      >
        <Icon className="h-[17px] w-[17px] shrink-0" />
        <span className="truncate font-body">{item.label}</span>
        {renderBadge(count, isActive)}
      </button>
    );
  };

  return (
    <aside className="zone-sidebar flex h-full w-full flex-col border-r border-shell-border bg-shell text-shell-foreground">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-shell-border px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <FdsLogo size="sm" />
          <div className="min-w-0 truncate font-display text-sm font-bold text-shell-foreground">
            FDS 傢私設計管理平台
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="關閉選單"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-shell-muted transition-colors hover:bg-shell-accent hover:text-shell-accent-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable nav body */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
        {visibleSections.map((section) => {
          const SectionIcon = section.icon;
          const scrollChildren = filterNavChildren(section.children, isAdmin, {
            quoteShareGuest,
            pm,
            profileRole,
          });
          const pinnedChildren = section.children.filter((child) => {
            if (!child.pinned) return false;
            if (child.hidden) return false;
            if (!navChildVisible(child, isAdmin, profileRole)) return false;
            if (
              quoteShareGuest &&
              (child.view === 'customer-org-account' || child.view === 'fds2-customer-org')
            ) {
              return false;
            }
            return true;
          });
          const allChildren = [...scrollChildren, ...pinnedChildren];
          const isSectionActive = section.id === activeSection;
          const isExpanded = expandedSection === section.id;

          if (allChildren.length === 1) {
            const single = allChildren[0];
            const isActive = navItemIsActive(single.view, currentView);
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => {
                  onViewChange(single.view);
                  onClose();
                }}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] font-medium transition-colors duration-150',
                  isActive
                    ? 'bg-shell-primary text-shell-primary-foreground shadow-sm'
                    : 'text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground',
                )}
              >
                <SectionIcon className="h-[18px] w-[18px] shrink-0" />
                <span className="truncate font-display">{section.label}</span>
                {single.view === 'fds2-quote-trash'
                  ? renderBadge(trashCount, isActive)
                  : null}
              </button>
            );
          }

          if (allChildren.length === 0 && !(pm && section.id === 'quote')) {
            return null;
          }

          return (
            <div key={section.id} className="space-y-0.5">
              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={() =>
                  setExpandedSection((prev) => (prev === section.id ? null : section.id))
                }
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] font-medium transition-colors duration-150',
                  isSectionActive
                    ? 'bg-shell-primary/15 text-shell-foreground'
                    : 'text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground',
                )}
              >
                <SectionIcon
                  className={cn(
                    'h-[18px] w-[18px] shrink-0',
                    isSectionActive && 'text-shell-primary',
                  )}
                />
                <span className="truncate font-display">{section.label}</span>
                <ChevronDown
                  className={cn(
                    'ml-auto h-4 w-4 shrink-0 transition-transform duration-200',
                    isExpanded && 'rotate-180',
                  )}
                />
              </button>

              <AnimatePresence initial={false}>
                {isExpanded ? (
                  <motion.div
                    initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                    animate={reduceMotion ? { opacity: 1 } : { height: 'auto', opacity: 1 }}
                    exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                    transition={{ duration: reduceMotion ? 0.1 : 0.2, ease: inkEase }}
                    className="overflow-hidden"
                  >
                    <div className="ml-4 space-y-0.5 border-l border-shell-border pl-2.5 py-1">
                      {scrollChildren.map((item) => renderChildItem(item))}
                      {pinnedChildren.map((item) =>
                        renderChildItem(
                          item,
                          item.view === 'fds2-quote-trash' ? trashCount : undefined,
                        ),
                      )}
                      {scrollChildren.length === 0 && pm && section.id === 'quote' ? (
                        <p className="px-2 py-1 text-xs leading-5 text-shell-muted">
                          平面圖、房間、配置傢俬和邀請客戶都在工作區。已確認的方案在客戶專區的報價方案。
                        </p>
                      ) : null}
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="shrink-0 space-y-3 border-t border-shell-border px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-shell-muted">
            {isDarkMode ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            <span className="font-body text-[12px]">
              {isDarkMode ? '深色模式' : '淺色模式'}
            </span>
          </div>
          <Switch
            checked={isDarkMode}
            onCheckedChange={onToggleDarkMode}
            className="scale-90"
          />
        </div>

        {userEmail ? (
          <div className="space-y-2 border-t border-shell-border pt-2.5">
            <p className="truncate text-xs text-shell-muted" title={staffName ?? userEmail}>
              {staffName ?? userEmail}
            </p>
            <div className="flex items-center gap-2">
              {!clientOnly && opensProductionPms && onOpenPms ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={openingPms}
                  onClick={onOpenPms}
                  className="h-8 flex-1 justify-center gap-1.5 border border-shell-border text-xs text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground"
                >
                  <span
                    aria-hidden="true"
                    className="inline-block h-[15px] w-3 shrink-0 bg-current"
                    style={{
                      mask: 'url(/images/pms-logo-mark.png) center / contain no-repeat',
                      WebkitMask: 'url(/images/pms-logo-mark.png) center / contain no-repeat',
                    }}
                  />
                  PMS
                </Button>
              ) : null}
              {onSignOut ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onSignOut}
                  className="h-8 flex-1 justify-center gap-1.5 border border-shell-border text-xs text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  登出
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
