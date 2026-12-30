import { invokeWithUserJwt } from '@/lib/invokeEdgeFunction';
import { supabase } from '@/lib/supabase';

export type EmailLogStatus = 'success' | 'failed';

export type EmailNotificationLog = {
  id: string;
  sentAt: string;
  recipient: string;
  notificationType: string;
  relatedQuoteId: string | null;
  relatedProductId: string | null;
  status: EmailLogStatus;
  errorMessage: string | null;
  provider: string | null;
  resendOf: string | null;
  payload: Record<string, unknown>;
};

export type NotificationRule = {
  ruleKey: string;
  name: string;
  description: string;
  cronJobName: string | null;
  scheduleLabel: string;
  isActive: boolean;
  sendEmail: boolean;
  sendWhatsapp: boolean;
  recipients: string[];
  templatePreview: string;
  updatedAt: string;
};

export const EMAIL_TYPE_LABELS: Record<string, string> = {
  wa_delivery_reminder: '送貨／安裝 WhatsApp 提醒',
  quote_email_manual: '客戶報價電郵（手動）',
  quote_email_follow_up: '客戶報價電郵（自動跟進）',
  quote_customer_request: '客戶報價選擇通知 PM',
  quote_view: '客戶查看報價通知 PM',
  quote_performance_weekly: '每週報價表現匯報',
  document_parse_digest: '供應商文件解析每日摘要',
  login_weekly_digest: '每週登入紀錄摘要',
  upload_log_report: 'Shopify 上載紀錄',
  client_login: '客戶登入通知',
  daily_report: '每日動態報告',
  factory_upload: '廠家上載通知',
};

type LogRow = {
  id: string;
  sent_at: string;
  recipient: string;
  notification_type: string;
  related_quote_id: string | null;
  related_product_id: string | null;
  status: string;
  error_message: string | null;
  provider: string | null;
  resend_of: string | null;
  payload: Record<string, unknown> | null;
};

type RuleRow = {
  rule_key: string;
  name: string;
  description: string;
  cron_job_name: string | null;
  schedule_label: string;
  is_active: boolean;
  send_email: boolean;
  send_whatsapp: boolean;
  recipients: string[] | null;
  template_preview: string;
  updated_at: string;
};

type PostgrestError = { code?: string; message: string } | null;

type LogTable = {
  select: (columns: string) => {
    order: (
      column: string,
      options: { ascending: boolean },
    ) => {
      limit: (count: number) => Promise<{ data: LogRow[] | null; error: PostgrestError }>;
    };
  };
};

type RuleTable = {
  select: (columns: string) => {
    order: (
      column: string,
      options: { ascending: boolean },
    ) => Promise<{ data: RuleRow[] | null; error: PostgrestError }>;
  };
  update: (values: Record<string, unknown>) => {
    eq: (column: string, value: string) => Promise<{ error: PostgrestError }>;
  };
};

function logsTable(): LogTable {
  return (supabase as unknown as { from: (table: string) => LogTable }).from(
    'email_notification_logs',
  );
}

function rulesTable(): RuleTable {
  return (supabase as unknown as { from: (table: string) => RuleTable }).from(
    'fds_notification_rules',
  );
}

export function isMissingEmailLogTable(error: PostgrestError): boolean {
  if (!error) return false;
  const text = `${error.code ?? ''} ${error.message}`;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    /schema cache|does not exist|Could not find the table/i.test(text)
  );
}

function fromRow(row: LogRow): EmailNotificationLog {
  return {
    id: row.id,
    sentAt: row.sent_at,
    recipient: row.recipient,
    notificationType: row.notification_type,
    relatedQuoteId: row.related_quote_id,
    relatedProductId: row.related_product_id,
    status: row.status === 'failed' ? 'failed' : 'success',
    errorMessage: row.error_message,
    provider: row.provider,
    resendOf: row.resend_of,
    payload: row.payload && typeof row.payload === 'object' ? row.payload : {},
  };
}

function fromRuleRow(row: RuleRow): NotificationRule {
  return {
    ruleKey: row.rule_key,
    name: row.name,
    description: row.description ?? '',
    cronJobName: row.cron_job_name,
    scheduleLabel: row.schedule_label ?? '',
    isActive: row.is_active !== false,
    sendEmail: row.send_email !== false,
    sendWhatsapp: row.send_whatsapp === true,
    recipients: Array.isArray(row.recipients)
      ? row.recipients.map((v) => String(v ?? '').trim()).filter(Boolean)
      : [],
    templatePreview: row.template_preview ?? '',
    updatedAt: row.updated_at,
  };
}

export async function loadEmailNotificationLogs(): Promise<{
  rows: EmailNotificationLog[];
  missingTable: boolean;
  error: string | null;
}> {
  const { data, error } = await logsTable()
    .select(
      'id, sent_at, recipient, notification_type, related_quote_id, related_product_id, status, error_message, provider, resend_of, payload',
    )
    .order('sent_at', { ascending: false })
    .limit(200);
  if (error) {
    if (isMissingEmailLogTable(error)) return { rows: [], missingTable: true, error: null };
    return { rows: [], missingTable: false, error: error.message };
  }
  return { rows: (data ?? []).map(fromRow), missingTable: false, error: null };
}

export async function loadNotificationRules(): Promise<{
  rules: NotificationRule[];
  error: string | null;
}> {
  const { data, error } = await rulesTable()
    .select(
      'rule_key, name, description, cron_job_name, schedule_label, is_active, send_email, send_whatsapp, recipients, template_preview, updated_at',
    )
    .order('name', { ascending: true });
  if (error) {
    return { rules: [], error: error.message };
  }
  return { rules: (data ?? []).map(fromRuleRow), error: null };
}

export async function updateNotificationRule(
  ruleKey: string,
  patch: Partial<{
    isActive: boolean;
    sendEmail: boolean;
    sendWhatsapp: boolean;
    recipients: string[];
  }>,
): Promise<{ ok: boolean; error: string | null }> {
  const dbPatch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.isActive !== undefined) dbPatch.is_active = patch.isActive;
  if (patch.sendEmail !== undefined) dbPatch.send_email = patch.sendEmail;
  if (patch.sendWhatsapp !== undefined) dbPatch.send_whatsapp = patch.sendWhatsapp;
  if (patch.recipients !== undefined) dbPatch.recipients = patch.recipients;

  const { error } = await rulesTable().update(dbPatch).eq('rule_key', ruleKey);
  if (error) return { ok: false, error: error.message };
  return { ok: true, error: null };
}

export async function resendEmailNotification(
  row: EmailNotificationLog,
): Promise<{ ok: boolean; error: string | null }> {
  if (row.notificationType !== 'upload_log_report') {
    return { ok: false, error: '這種類型還沒有重發入口' };
  }
  const payload = row.payload;
  const { error } = await invokeWithUserJwt('send-upload-log-report-email', {
    test: payload.test === true,
    to: row.recipient,
    forward_to: typeof payload.forward_to === 'string' ? payload.forward_to : undefined,
    include_all_dates: payload.include_all_dates === true,
    day_count: typeof payload.day_count === 'number' ? payload.day_count : undefined,
    resend_of: row.id,
  });
  if (error) return { ok: false, error };
  return { ok: true, error: null };
}
