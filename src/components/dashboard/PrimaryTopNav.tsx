import { cn } from '@/lib/utils';
import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { toast } from 'sonner';
import { NAV_CONFIG, type PrimaryItem } from './navConfig';
import { type PrimarySection } from '@/types/product';
import { useAuth } from '@/contexts/AuthProvider';
import { usePmsStaffName } from '@/hooks/use-pms-staff-name';
import { usePlatformRole } from '@/hooks/use-platform-role';
import { Button } from '@/components/ui/button';
import { SystemFeedbackButton } from './SystemFeedback';
import { FdsLogo } from '@/components/brand/FdsLogo';
import { NavInk } from '@/components/motion/NavInk';
import { supabase } from '@/lib/supabase';
import { FURNITURE_PRODUCTION_REF, projectRefFromUrl } from '@/lib/pmsProject';

const opensProductionPms =
  projectRefFromUrl(import.meta.env.VITE_SUPABASE_URL ?? '') === FURNITURE_PRODUCTION_REF;

interface PrimaryTopNavProps {
  activeSection: PrimarySection;
  onSectionChange: (section: PrimarySection) => void;
  isConnected?: boolean;
  clientOnly?: boolean;
  hiddenSections?: PrimarySection[];
}

export function PrimaryTopNav({
  activeSection,
  onSectionChange,
  clientOnly = false,
  hiddenSections = [],
}: PrimaryTopNavProps) {
  const { user, signOut } = useAuth();
  const [openingPms, setOpeningPms] = useState(false);
  const staffName = usePmsStaffName(user?.id);
  const { profileRole } = usePlatformRole();
  const role = (profileRole ?? '').toLowerCase();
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
      const { data, error } = await supabase.functions.invoke<{ tokenHash: string }>(
        'supabase-functions-fds-session-guard',
        { body: { action: 'open_pms', protocol: 'auth-session' } },
      );
      if (error || !data?.tokenHash) throw error ?? new Error('Missing PMS SSO token');

      const form = document.createElement('form');
      form.action = 'https://bwteam-project.com/api/bwf/sso/return';
      form.method = 'POST';
      const token = document.createElement('input');
      token.type = 'hidden';
      token.name = 'token_hash';
      token.value = data.tokenHash;
      form.append(token);
      document.body.append(form);
      try {
        form.submit();
      } finally {
        form.remove();
      }
    } catch {
      toast.error('未能開啟 PMS，請稍後重試。');
    } finally {
      setOpeningPms(false);
    }
  };

  return (
    <header className="zone-top-nav sticky top-0 z-40 flex h-[56px] shrink-0 items-center border-b border-shell-border bg-shell px-3 text-shell-foreground sm:h-[68px] sm:px-6">
      {/* Logo */}
      <div className="mr-3 flex shrink-0 items-center gap-2 sm:mr-8 sm:gap-3">
        <FdsLogo size="md" />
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

      {/* Primary nav */}
      <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
        <div className="ml-4 flex shrink-0 items-center gap-3 border-l border-shell-border pl-4">
          {!clientOnly && opensProductionPms && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 px-2 text-xs text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground"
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
          <SystemFeedbackButton pageLabel={activeSection} />
          <span className="hidden max-w-[180px] truncate text-xs text-shell-muted sm:inline">
            {staffName ?? user.email}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 text-xs text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground"
            onClick={() => void signOut()}
          >
            <LogOut className="h-3.5 w-3.5" />
            登出
          </Button>
        </div>
      )}
    </header>
  );
}
