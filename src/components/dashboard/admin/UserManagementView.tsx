import { useState, useEffect, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { UserCog, UserPlus, Check, X, Power, Mail, Loader2, RefreshCw } from 'lucide-react';
import {
  PERMISSIONS, ROLE_PERMISSIONS, rolePresentation,
  type PlatformUser, type UserRole,
} from '@/constants/analytics-mock';
import {
  fetchPlatformUsers, updatePlatformUserProfile, invitePlatformUser,
} from '@/lib/adminApi';
import { toast } from 'sonner';
import { Modal, ModalButton } from '@/components/ui/modal';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EmptyState } from '@/components/ui/empty-state';

const ROLE_OPTIONS: UserRole[] = ['admin', 'uploader', 'pm', 'designer', 'client'];
const PERMISSION_ROLES: UserRole[] = [...ROLE_OPTIONS, 'supplier'];

function isUserRole(role: string): role is UserRole {
  return (PERMISSION_ROLES as string[]).includes(role);
}

/** Keep the current role selectable when it is outside the staff/client list (e.g. 廠家). */
function rolesForUser(role: string): string[] {
  if (!role || (ROLE_OPTIONS as string[]).includes(role)) return ROLE_OPTIONS;
  return [...ROLE_OPTIONS, role];
}

function fmt(d: string) {
  const x = new Date(d);
  if (Number.isNaN(x.getTime()) || x.getTime() <= 0) return '—';
  return `${x.getFullYear()}/${String(x.getMonth() + 1).padStart(2, '0')}/${String(x.getDate()).padStart(2, '0')} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`;
}

export function UserManagementView() {
  const [users, setUsers] = useState<PlatformUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('uploader');
  const [permRole, setPermRole] = useState<UserRole>('uploader');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    const data = await fetchPlatformUsers(silent);
    setUsers(data);
    if (!silent) setLoading(false);
    else setRefreshing(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleActive = async (id: string) => {
    const u = users.find((x) => x.id === id);
    if (!u) return;
    const next = !u.active;
    setUsers((prev) => prev.map((x) => (x.id === id ? { ...x, active: next } : x)));
    const res = await updatePlatformUserProfile(id, { active: next });
    if (res.ok) {
      toast.success(next ? '已啟用帳號' : '已停用帳號', { description: u.name });
    } else {
      setUsers((prev) => prev.map((x) => (x.id === id ? { ...x, active: u.active } : x)));
      toast.error('更新失敗', { description: res.error });
    }
  };

  const changeRole = async (id: string, role: UserRole) => {
    const prev = users.find((x) => x.id === id)?.role;
    setUsers((prevUsers) => prevUsers.map((u) => (u.id === id ? { ...u, role } : u)));
    const res = await updatePlatformUserProfile(id, { role });
    if (res.ok) {
      toast.success('已更新角色', { description: rolePresentation(role).label });
    } else {
      if (prev) {
        setUsers((prevUsers) => prevUsers.map((u) => (u.id === id ? { ...u, role: prev } : u)));
      }
      toast.error('更新失敗', { description: res.error });
    }
  };

  const invite = async () => {
    const email = inviteEmail.trim();
    if (!email) {
      toast.error('請輸入電郵');
      return;
    }
    const res = await invitePlatformUser(email, inviteRole);
    if (res.ok) {
      toast.success('已新增用戶', { description: email });
      setShowInvite(false);
      setInviteEmail('');
      await load(true);
    } else {
      toast.error('邀請失敗', { description: res.error });
    }
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-muted/30 px-4 md:px-6 py-3">
        <div className="flex items-center gap-2">
          <UserCog className="h-4 w-4 text-primary" />
          <h2 className="fds-page-title">用戶管理</h2>
          <span className="font-mono-data text-[11px] text-muted-foreground">
            {users.length} 位用戶 · {users.filter((u) => u.active).length} 啟用中
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} /> 同步
          </button>
          <button
            type="button"
            onClick={() => setShowInvite(true)}
            className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-sm hover:opacity-90"
          >
            <UserPlus className="h-3.5 w-3.5" /> 邀請新用戶
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-4 py-5 md:px-6">
        <div className="mx-auto max-w-none space-y-6">
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            {users.length === 0 ? (
              <EmptyState
                title="尚無用戶資料"
                description="請確認 PMS 用戶已同步，或按上方的「同步」重新載入。"
              />
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-5 py-2.5 text-left font-medium">用戶</th>
                    <th className="px-3 py-2.5 text-left font-medium">角色</th>
                    <th className="px-3 py-2.5 text-left font-medium">最後登入</th>
                    <th className="px-3 py-2.5 text-center font-medium">狀態</th>
                    <th className="px-3 py-2.5 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {users.map((u) => {
                    const roleMeta = rolePresentation(u.role);
                    return (
                    <tr key={u.id} className="hover:bg-muted/30">
                      <td className="px-5 py-2.5">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 font-display text-[12px] font-bold text-primary">
                            {(u.name || u.email || '?').slice(0, 1)}
                          </div>
                          <div>
                            <p className="font-body text-[13px] font-medium text-foreground">{u.name}</p>
                            <p className="font-mono-data text-[10.5px] text-muted-foreground">{u.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <Select
                          value={u.role || undefined}
                          onValueChange={(value) => {
                            if (isUserRole(value)) void changeRole(u.id, value);
                          }}
                        >
                          <SelectTrigger
                            aria-label={`${u.name || u.email} 的角色`}
                            className={cn('h-auto w-auto gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium [&>svg]:h-3 [&>svg]:w-3 [&>svg]:opacity-60', roleMeta.className)}
                          >
                            <SelectValue placeholder={roleMeta.label} />
                          </SelectTrigger>
                          <SelectContent>
                            {rolesForUser(u.role).map((r) => (
                              <SelectItem key={r} value={r}>{rolePresentation(r).label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                      <td className="px-3 py-2.5 font-mono-data text-[11.5px] text-muted-foreground">{fmt(u.lastLogin)}</td>
                      <td className="px-3 py-2.5 text-center">
                        <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium', u.active ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-600' : 'border-border bg-muted text-muted-foreground')}>
                          {u.active ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                          {u.active ? '啟用' : '停用'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void toggleActive(u.id)}
                          className={cn('inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px]', u.active ? 'border-border text-rose-500 hover:bg-rose-500/10' : 'border-border text-emerald-600 hover:bg-emerald-500/10')}
                        >
                          <Power className="h-3 w-3" /> {u.active ? '停用' : '啟用'}
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
              <h3 className="font-display text-sm font-bold">角色權限設定</h3>
              <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-border bg-background p-0.5">
                {PERMISSION_ROLES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setPermRole(r)}
                    className={cn('rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors', permRole === r ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
                  >
                    {rolePresentation(r).label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3">
              {PERMISSIONS.map((perm, i) => {
                const allowed = ROLE_PERMISSIONS[permRole][i];
                return (
                  <div key={perm} className={cn('flex items-center justify-between rounded-lg border px-3 py-2', allowed ? 'border-primary/20 bg-primary/5' : 'border-border')}>
                    <span className="font-body text-[12.5px] text-foreground">{perm}</span>
                    <span className={cn('flex h-5 w-5 items-center justify-center rounded-full', allowed ? 'bg-emerald-500/15 text-emerald-600' : 'bg-muted text-muted-foreground/50')}>
                      {allowed ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <Modal
        open={showInvite}
        onOpenChange={(open) => { if (!open) setShowInvite(false); }}
        size="md"
        icon={<UserPlus className="h-6 w-6" />}
        title="邀請新用戶"
        description="輸入新用戶的電郵地址並指派角色，對方會收到邀請連結。"
        footer={
          <>
            <ModalButton onClick={() => void invite()}>
              <UserPlus className="h-4 w-4" /> 新增用戶
            </ModalButton>
            <ModalButton variant="secondary" onClick={() => setShowInvite(false)}>
              取消
            </ModalButton>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1 block font-body text-[12px] font-medium text-muted-foreground">電郵地址</label>
            <div className="relative">
              <Mail className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                type="email"
                placeholder="name@company.com"
                className="w-full rounded-lg border border-border bg-background pl-8 pr-3 py-2 font-body text-[13px] focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-body text-[12px] font-medium text-muted-foreground">指派角色</label>
            <div className="flex flex-wrap gap-1.5">
              {ROLE_OPTIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setInviteRole(r)}
                  className={cn('rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors', inviteRole === r ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:text-foreground')}
                >
                  {rolePresentation(r).label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
