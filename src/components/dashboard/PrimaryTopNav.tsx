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
    <header className="zone-top-nav sticky top-0 z-40 flex h-[56px] shrink-0 items-center border-b border-shell-border bg-shell px-3 text-shell-foreground sm:h-[68px] sm:px-6">
      {/* Mobile menu button */}
      {onOpenMobileNav ? (
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="開啟主選單"
          className="mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-shell-border text-shell-foreground transition-colors hover:bg-shell-accent hover:text-shell-accent-foreground lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>
      ) : null}

      {/* Logo */}
      <div className="mr-2 flex min-w-0 shrink items-center gap-2 sm:mr-6 sm:shrink-0 sm:gap-3 lg:mr-8">
        <FdsLogo size="md" />
        <span className="min-w-0 truncate font-display text-sm font-bold text-shell-foreground sm:hidden">
          {activeSectionLabel}
        </span>
        <div className="hidden min-w-0 flex-col sm:flex" style={{ gap: '2px' }}>
          <div
            className="text-shell-foreground"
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
          <div className="text-shell-muted" style={{ fontSize: '13px', lineHeight: '1.4' }}>
            傢私設計管理平台
          </div>
        </div>
      </div>

      {/* Primary nav — desktop only; mobile/tablet uses MobileNavDrawer */}
      <nav className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] lg:flex [&::-webkit-scrollbar]:hidden">
        {visibleSections.map((p: PrimaryItem) => {
          const Icon = p.icon;
          const active = p.id === activeSection;
          return (
            <button
              key={p.id}
              onClick={() => onSectionChange(p.id)}
              className={cn(
                'relative flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium transition-colors duration-200 sm:h-10 sm:gap-2 sm:px-3.5 sm:text-[13.5px]',
                active
                  ? 'text-shell-primary-foreground'
                  : 'text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground',
              )}
            >
              {active ? (
                <NavInk
                  layoutId="primary-section-ink"
                  className="absolute inset-0 z-0 rounded-lg bg-shell-primary shadow-sm"
                />
              ) : null}
              <Icon className="relative z-10 h-4 w-4 sm:h-[18px] sm:w-[18px]" />
              <span className="relative z-10 font-display whitespace-nowrap">{p.label}</span>
            </button>
          );
        })}
      </nav>

      {user && (
        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-3 lg:ml-4 lg:border-l lg:border-shell-border lg:pl-4">
          {!clientOnly && opensProductionPms && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="hidden h-8 gap-1.5 px-2 text-xs text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground sm:inline-flex"
              disabled={openingPms}
              onClick={() => void openPms()}
              aria-label="開啟 PMS"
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
          )}
          <SystemFeedbackButton pageLabel={activeSection} compactOnMobile />
          <span className="hidden max-w-[180px] truncate text-xs text-shell-muted xl:inline">
            {staffName ?? user.email}
          </span>
          <Button
            variant="ghost"
            size="sm"
            aria-label="登出"
            className="h-8 gap-1.5 px-2 text-xs text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground sm:px-3"
            onClick={() => void signOut()}
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">登出</span>
          </Button>
        </div>
      )}
    </header>
  );
}
