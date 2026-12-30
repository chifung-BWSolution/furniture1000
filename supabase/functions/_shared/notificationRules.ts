import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

export type NotificationRule = {
  rule_key: string;
  is_active: boolean;
  send_email: boolean;
  send_whatsapp: boolean;
  recipients: string[];
};

/**
 * Load a rule from `public.fds_notification_rules`.
 * Returns `null` when the table or row does not exist yet so callers remain backward-compatible.
 */
export async function loadNotificationRule(
  admin: SupabaseClient,
  ruleKey: string,
): Promise<NotificationRule | null> {
  try {
    const { data, error } = await admin
      .from("fds_notification_rules")
      .select("rule_key, is_active, send_email, send_whatsapp, recipients")
      .eq("rule_key", ruleKey)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as {
      rule_key?: string;
      is_active?: boolean;
      send_email?: boolean;
      send_whatsapp?: boolean;
      recipients?: unknown;
    };
    const recipients = Array.isArray(row.recipients)
      ? row.recipients.map((v) => String(v ?? "").trim()).filter(Boolean)
      : [];
    return {
      rule_key: String(row.rule_key ?? ruleKey),
      is_active: row.is_active !== false,
      send_email: row.send_email !== false,
      send_whatsapp: row.send_whatsapp === true,
      recipients,
    };
  } catch {
    return null;
  }
}

export type NotificationLogEntry = {
  recipient: string;
  notification_type: string;
  related_quote_id?: string | null;
  related_product_id?: string | null;
  status: "success" | "failed";
  error_message?: string | null;
  provider?: string | null;
  message_id?: string | null;
  payload?: Record<string, unknown>;
};

export async function logNotificationEvent(
  admin: SupabaseClient,
  entry: NotificationLogEntry,
): Promise<void> {
  try {
    const { error } = await admin.from("email_notification_logs").insert({
      recipient: entry.recipient,
      notification_type: entry.notification_type,
      related_quote_id: entry.related_quote_id ?? null,
      related_product_id: entry.related_product_id ?? null,
      status: entry.status,
      error_message: entry.error_message ? entry.error_message.slice(0, 1000) : null,
      provider: entry.provider ?? null,
      message_id: entry.message_id ?? null,
      payload: entry.payload ?? {},
    });
    if (error) {
      console.error("[notificationRules] email_notification_logs insert:", error.message);
    }
  } catch (err) {
    console.error("[notificationRules] log failed:", err instanceof Error ? err.message : String(err));
  }
}
