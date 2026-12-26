import { cn } from '@/lib/utils';
import { useState } from 'react';
import { LogOut, Menu } from 'lucide-react';
import { NAV_CONFIG, getSection, type PrimaryItem } from './navConfig';
import { type PrimarySection } from '@/types/product';
import { useAuth } from '@/contexts/AuthProvider';
import { usePmsStaffName } from '@/hooks/use-pms-staff-name';
import { usePlatformRole } from '@/hooks/use-platform-role';
import { Button } from '@/components/ui/button';
import { SystemFeedbackButton } from './SystemFeedback';
import { FdsLogo } from '@/components/brand/FdsLogo';
import { NavInk } from '@/components/motion/NavInk';
import { launchPmsSso, opensProductionPms } from '@/lib/openPmsSso';

interface PrimaryTopNavProps {
  activeSection: PrimarySection;
  onSectionChange: (section: PrimarySection) => void;
  isConnected?: boolean;
  clientOnly?: boolean;
  hiddenSections?: PrimarySection[];
  onOpenMobileNav?: () => void;
}

export function PrimaryTopNav({
  activeSection,
  onSectionChange,
  clientOnly = false,
  hiddenSections = [],
  onOpenMobileNav,
}: PrimaryTopNavProps) {
  const { user, signOut } = useAuth();
  const [openingPms, setOpeningPms] = useState(false);
  const staffName = usePmsStaffName(user?.id);
  const { profileRole } = usePlatformRole();
  const role = (profileRole ?? '').toLowerCase();
  const activeSectionLabel = getSection(activeSection).label;
  const visibleSections = NAV_CONFIG.filter((p) => {
    if (hiddenSections.includes(p.id)) return false;
    if (clientOnly && p.id !== 'customers') return false;
    if (p.visibleTo && p.visibleTo.length > 0) {
      return p.visibleTo.some((item) => item.toLowerCase() === role);
    }
    return true;
  });

  const openPms = async () => {
    setOpeningPms(true);
    try {
      await launchPmsSso();
    } finally {
      setOpeningPms(false);
    }
  };

  return (
    <header className="zone-top-nav sticky top-0 z-40 flex shrink-0 flex-col shadow-md shadow-slate-950/15">
      {/* Row 1: Mobile menu, Logo, Utility controls (deep navy #131826) */}
      <div className="flex h-[56px] items-center border-b border-white/[0.07] bg-[#131826] px-3 text-shell-foreground sm:h-[60px] sm:px-6">
        {/* Mobile menu button */}
        {onOpenMobileNav ? (
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="開啟主選單"
            className="mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 text-slate-200 transition-colors hover:bg-white/[0.08] hover:text-white lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
        ) : null}

        {/* Logo */}
        <div className="mr-2 flex min-w-0 shrink items-center gap-2 sm:mr-6 sm:shrink-0 sm:gap-3">
          <FdsLogo size="md" />
          <span className="min-w-0 truncate font-display text-sm font-bold text-white sm:hidden">
            {activeSectionLabel}
          </span>
          <div className="hidden min-w-0 flex-col sm:flex" style={{ gap: '2px' }}>
            <div
              className="text-white"
              style={{
                fontFamily: 'inherit',
                fontSize: '16px',
                fontWeight: 700,
                lineHeight: '1.35',
                letterSpacing: '-0.01em',
              }}
            >
              FDS Furniture Design Platform
            </div>
            <div className="text-slate-400" style={{ fontSize: '13px', lineHeight: '1.4' }}>
              傢私設計管理平台
            </div>
          </div>
        </div>

        {user && (
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            {!clientOnly && opensProductionPms && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="hidden h-8 gap-1.5 rounded-lg px-2.5 text-xs text-slate-300 hover:bg-white/[0.06] hover:text-white sm:inline-flex"
                disabled={openingPms}
                onClick={() => void openPms()}
                aria-label="開啟 PMS"
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-[15px] w-3 shrink-0 bg-current text-indigo-400"
                  style={{
                    mask: 'url(/images/pms-logo-mark.png) center / contain no-repeat',
                    WebkitMask: 'url(/images/pms-logo-mark.png) center / contain no-repeat',
                  }}
                />
                PMS
              </Button>
            )}
            <SystemFeedbackButton pageLabel={activeSection} compactOnMobile />
            <span className="hidden max-w-[180px] truncate text-xs text-slate-400 xl:inline">
              {staffName ?? user.email}
            </span>
            <div className="hidden h-3.5 w-px bg-white/10 sm:block" />
            <Button
              variant="ghost"
              size="sm"
              aria-label="登出"
              className="h-8 gap-1.5 rounded-lg px-2 text-xs text-slate-300 hover:bg-rose-500/10 hover:text-rose-300 sm:px-2.5"
              onClick={() => void signOut()}
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">登出</span>
            </Button>
          </div>
        )}
      </div>

      {/* Row 2: Primary nav — desktop only (Variant A: #1a2235 with glowing indigo underline) */}
      {!clientOnly && visibleSections.length > 1 && (
        <nav className="hidden h-[46px] items-center gap-0.5 overflow-x-auto border-b border-slate-900/80 bg-[#1a2235] px-3 [-ms-overflow-style:none] [scrollbar-width:none] sm:px-6 lg:flex [&::-webkit-scrollbar]:hidden">
          {visibleSections.map((p: PrimaryItem) => {
            const Icon = p.icon;
            const active = p.id === activeSection;
            return (
              <button
                key={p.id}
                onClick={() => onSectionChange(p.id)}
                className={cn(
                  'group relative flex h-full shrink-0 items-center gap-1.5 px-3.5 text-[13.5px] font-medium transition-colors duration-200',
                  active
                    ? 'bg-indigo-500/[0.08] text-white'
                    : 'text-slate-400 hover:bg-white/[0.03] hover:text-slate-100',
                )}
              >
                {active ? (
                  <NavInk
                    layoutId="primary-section-ink"
                    className="absolute bottom-0 left-2.5 right-2.5 z-10 h-[2px] rounded-t-full bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.8)]"
                  />
                ) : null}
                <Icon
                  className={cn(
                    'relative z-10 h-[16px] w-[16px] transition-colors',
                    active
                      ? 'text-indigo-400'
                      : 'text-slate-500 group-hover:text-slate-300',
                  )}
                />
                <span className="relative z-10 font-display whitespace-nowrap">{p.label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </header>
  );
}
