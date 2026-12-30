import { useEffect, useMemo, useState } from 'react';
import { Bell, Eye, Loader2, Mail, RefreshCw, Save, ScrollText } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  EMAIL_TYPE_LABELS,
  loadEmailNotificationLogs,
  loadNotificationRules,
  resendEmailNotification,
  updateNotificationRule,
  type EmailNotificationLog,
  type NotificationRule,
} from '@/lib/emailNotificationLogs';

function typeLabel(type: string): string {
  return EMAIL_TYPE_LABELS[type] ?? type;
}

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-HK');
}

export function EmailNotificationsView() {
  const [tab, setTab] = useState<'rules' | 'logs'>('rules');
  const [rules, setRules] = useState<NotificationRule[]>([]);
  const [recipientDrafts, setRecipientDrafts] = useState<Record<string, string>>({});
  const [loadingRules, setLoadingRules] = useState(true);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [savingRuleKey, setSavingRuleKey] = useState<string | null>(null);
  const [previewRule, setPreviewRule] = useState<NotificationRule | null>(null);

  const [rows, setRows] = useState<EmailNotificationLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [missingTable, setMissingTable] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [resendingId, setResendingId] = useState<string | null>(null);

  const loadRules = () => {
    setLoadingRules(true);
    setRulesError(null);
    void loadNotificationRules().then((result) => {
      setRules(result.rules);
      setRulesError(result.error);
      const drafts: Record<string, string> = {};
      for (const r of result.rules) {
        drafts[r.ruleKey] = r.recipients.join(', ');
      }
      setRecipientDrafts(drafts);
      setLoadingRules(false);
    });
  };

  const loadLogs = () => {
    setLoadingLogs(true);
    void loadEmailNotificationLogs().then((result) => {
      setRows(result.rows);
      setMissingTable(result.missingTable);
      setLogsError(result.error);
      setLoadingLogs(false);
    });
  };

  const reloadAll = () => {
    loadRules();
    loadLogs();
  };

  useEffect(() => {
    reloadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleLogs = useMemo(
    () =>
      rows.filter((row) => {
        if (typeFilter !== 'all' && row.notificationType !== typeFilter) return false;
        if (statusFilter !== 'all' && row.status !== statusFilter) return false;
        return true;
      }),
    [rows, statusFilter, typeFilter],
  );

  const handleToggleRule = async (
    rule: NotificationRule,
    field: 'isActive' | 'sendEmail' | 'sendWhatsapp',
    nextValue: boolean,
  ) => {
    if (field === 'isActive' && !nextValue) {
      const ok = await confirm({
        title: '確定停用此通知規則？',
        description: `停用「${rule.name}」後，對應的排程在發送前將自動略過，不再發出通知。`,
        confirmLabel: '確定停用',
        cancelLabel: '取消',
        destructive: true,
      });
      if (!ok) return;
    }

    setSavingRuleKey(rule.ruleKey);
    const res = await updateNotificationRule(rule.ruleKey, { [field]: nextValue });
    setSavingRuleKey(null);
    if (!res.ok) {
      toast.error(`更新失敗：${res.error}`);
      return;
    }
    setRules((prev) =>
      prev.map((r) => (r.ruleKey === rule.ruleKey ? { ...r, [field]: nextValue } : r)),
    );
    toast.success(`已更新「${rule.name}」`);
  };

  const handleSaveRecipients = async (rule: NotificationRule) => {
    const raw = recipientDrafts[rule.ruleKey] ?? '';
    const list = raw
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    setSavingRuleKey(rule.ruleKey);
    const res = await updateNotificationRule(rule.ruleKey, { recipients: list });
    setSavingRuleKey(null);
    if (!res.ok) {
      toast.error(`儲存收件人失敗：${res.error}`);
      return;
    }
    setRules((prev) =>
      prev.map((r) => (r.ruleKey === rule.ruleKey ? { ...r, recipients: list } : r)),
    );
    setRecipientDrafts((prev) => ({ ...prev, [rule.ruleKey]: list.join(', ') }));
    toast.success(`已儲存「${rule.name}」的收件人設定`);
  };

  const resend = async (row: EmailNotificationLog) => {
    setResendingId(row.id);
    const result = await resendEmailNotification(row);
    setResendingId(null);
    if (!result.ok) {
      toast.error(result.error || '重發失敗');
      return;
    }
    toast.success(`已重發至 ${row.recipient}`);
    loadLogs();
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background text-foreground">
      {/* 固定頁頭與分頁列 */}
      <header className="shrink-0 border-b border-border bg-card px-4 py-3 md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <Mail className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-foreground md:text-lg">
                電郵與通知設定
              </h1>
              <p className="text-xs text-muted-foreground">
                統一管理全部自動化通知規則（開關／管道／收件人／樣板預覽）與永久發送紀錄
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant="secondary">規則 {rules.length} 條</Badge>
            <Badge variant="outline">紀錄 {rows.length} 筆</Badge>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={reloadAll}
              className="gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重新載入
            </Button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
            <Button
              type="button"
              size="sm"
              variant={tab === 'rules' ? 'default' : 'ghost'}
              className="h-8 gap-1.5 text-xs"
              onClick={() => setTab('rules')}
            >
              <Bell className="h-3.5 w-3.5" />
              通知規則設定（{rules.length}）
            </Button>
            <Button
              type="button"
              size="sm"
              variant={tab === 'logs' ? 'default' : 'ghost'}
              className="h-8 gap-1.5 text-xs"
              onClick={() => setTab('logs')}
            >
              <ScrollText className="h-3.5 w-3.5" />
              發送紀錄（{rows.length}）
            </Button>
          </div>

          {tab === 'logs' && (
            <div className="flex flex-wrap gap-2">
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="h-9 w-[200px] text-sm" aria-label="通知類型">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部類型</SelectItem>
                  {Object.entries(EMAIL_TYPE_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 w-[130px] text-sm" aria-label="發送狀態">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部狀態</SelectItem>
                  <SelectItem value="success">成功</SelectItem>
                  <SelectItem value="failed">失敗</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      </header>

      {/* 內部獨立滾動主內容 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        {tab === 'rules' ? (
          <div className="space-y-3">
            {rulesError && (
              <div className="rounded-xl border border-destructive/30 bg-card p-4 text-sm text-destructive">
                讀取通知規則失敗：{rulesError}
              </div>
            )}
            {loadingRules ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                載入通知規則中…
              </p>
            ) : rules.length === 0 ? (
              <EmptyState
                title="尚未建立通知規則"
                description="請確認資料庫已套用 fds_notification_rules migration。"
              />
            ) : (
              rules.map((rule) => {
                const saving = savingRuleKey === rule.ruleKey;
                return (
                  <section
                    key={rule.ruleKey}
                    className="rounded-xl border border-border bg-card p-4 shadow-sm md:p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-bold text-foreground">{rule.name}</h2>
                          <Badge variant={rule.isActive ? 'secondary' : 'outline'}>
                            {rule.isActive ? '啟用中' : '已停用'}
                          </Badge>
                          {rule.cronJobName && (
                            <Badge variant="outline" className="font-mono-data text-[10px]">
                              {rule.cronJobName}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {rule.description}
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          排程：{rule.scheduleLabel || '—'} · 規則鍵：{rule.ruleKey}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setPreviewRule(rule)}
                          className="gap-1.5"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          樣板預覽
                        </Button>
                        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5">
                          <span className="text-xs font-medium">啟用規則</span>
                          <Switch
                            checked={rule.isActive}
                            disabled={saving}
                            onCheckedChange={(checked) =>
                              void handleToggleRule(rule, 'isActive', checked)
                            }
                            aria-label={`啟用 ${rule.name}`}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-border/60 pt-3">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-muted-foreground">電郵管道</span>
                        <Switch
                          checked={rule.sendEmail}
                          disabled={saving}
                          onCheckedChange={(checked) =>
                            void handleToggleRule(rule, 'sendEmail', checked)
                          }
                          aria-label={`${rule.name} 電郵管道`}
                        />
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-muted-foreground">WhatsApp 管道</span>
                        <Switch
                          checked={rule.sendWhatsapp}
                          disabled={saving}
                          onCheckedChange={(checked) =>
                            void handleToggleRule(rule, 'sendWhatsapp', checked)
                          }
                          aria-label={`${rule.name} WhatsApp 管道`}
                        />
                      </div>

                      <div className="flex min-w-[260px] flex-1 items-center gap-2">
                        <Input
                          value={recipientDrafts[rule.ruleKey] ?? ''}
                          onChange={(e) =>
                            setRecipientDrafts((prev) => ({
                              ...prev,
                              [rule.ruleKey]: e.target.value,
                            }))
                          }
                          placeholder="固定收件人（逗號分隔；留空則由程式動態決定或使用預設值）"
                          className="h-8 text-xs"
                          aria-label={`${rule.name} 收件人`}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={() => void handleSaveRecipients(rule)}
                          className="h-8 shrink-0 gap-1 text-xs"
                        >
                          <Save className="h-3.5 w-3.5" />
                          儲存收件人
                        </Button>
                      </div>
                    </div>
                  </section>
                );
              })
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {missingTable && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                寄信紀錄還沒準備好，暫時看不到。請聯絡管理員。
              </div>
            )}
            {logsError && (
              <div className="rounded-xl border border-destructive/30 bg-card p-4 text-sm text-destructive">
                {logsError}
              </div>
            )}
            {loadingLogs ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                讀取發送紀錄…
              </p>
            ) : visibleLogs.length === 0 ? (
              <EmptyState
                title={rows.length === 0 ? '還沒有發送紀錄' : '沒有符合的紀錄'}
                description={
                  rows.length === 0
                    ? '系統寄出電郵或 WhatsApp 提醒後，這裡會列出每一筆的狀態。'
                    : '請調整上方的類型或狀態篩選，再試一次。'
                }
              />
            ) : (
              <ul className="space-y-2.5">
                {visibleLogs.map((row) => {
                  const related = row.relatedQuoteId || row.relatedProductId;
                  return (
                    <li
                      key={row.id}
                      className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">{row.recipient}</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {formatWhen(row.sentAt)} · {typeLabel(row.notificationType)}
                            {related ? ` · ${related}` : ''}
                            {row.provider ? ` · ${row.provider}` : ''}
                            {row.resendOf ? ' · 重發' : ''}
                          </p>
                          {row.errorMessage && (
                            <p className="mt-1 text-xs text-destructive">{row.errorMessage}</p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Badge
                            variant="outline"
                            className={
                              row.status === 'success'
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : 'border-red-300 bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300'
                            }
                          >
                            {row.status === 'success' ? '成功' : '失敗'}
                          </Badge>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={
                              resendingId === row.id ||
                              row.notificationType !== 'upload_log_report'
                            }
                            onClick={() => void resend(row)}
                            className="h-8 text-xs"
                          >
                            {resendingId === row.id ? '重發中…' : '重發'}
                          </Button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* 樣板預覽 Modal */}
      <Modal
        open={Boolean(previewRule)}
        onOpenChange={(open) => {
          if (!open) setPreviewRule(null);
        }}
        title={previewRule ? `樣板預覽 — ${previewRule.name}` : '樣板預覽'}
        description={previewRule?.description}
      >
        {previewRule && (
          <div className="space-y-3">
            <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-4 font-mono-data text-xs leading-relaxed text-foreground">
              {previewRule.templatePreview || '尚未設定樣板預覽文字。'}
            </pre>
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={() => setPreviewRule(null)}>
                關閉
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
