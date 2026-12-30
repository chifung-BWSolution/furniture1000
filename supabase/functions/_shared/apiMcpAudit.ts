/**
 * API + MCP 連接調用日誌。寫入失敗不可影響主流程。
 * 格式對齊 PMS public.api_mcp_call_logs。
 */

type InsertClient = {
  from: (table: string) => {
    insert: (row: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
  };
};

export type ApiMcpCallLogEntry = {
  actor: string;
  action: string;
  status?: "成功" | "失敗";
  meta?: Record<string, unknown> | null;
};

function clip(value: string, max: number): string {
  const text = value.trim() || "系統";
  return text.length > max ? text.slice(0, max) : text;
}

function env(name: string): string {
  try {
    return (typeof Deno === "undefined" ? "" : Deno.env.get(name) ?? "").trim();
  } catch {
    return "";
  }
}

export async function recordApiMcpCall(
  connectionId: string,
  entry: ApiMcpCallLogEntry,
  client?: InsertClient,
): Promise<void> {
  const row = {
    connection_id: clip(connectionId, 80),
    actor: clip(entry.actor || "系統", 120),
    action: clip(entry.action || "呼叫", 160),
    status: entry.status === "失敗" ? "失敗" : "成功",
    meta: entry.meta ?? null,
  };
  try {
    if (client) {
      const { error } = await client.from("api_mcp_call_logs").insert(row);
      if (error) console.warn("[api-mcp-audit] insert failed:", connectionId, error.message);
      return;
    }
    const url = env("SUPABASE_URL");
    const key = env("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) return;
    const response = await fetch(new URL("/rest/v1/api_mcp_call_logs", url), {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) console.warn("[api-mcp-audit] HTTP", connectionId, response.status);
  } catch (err) {
    console.warn("[api-mcp-audit] log error:", connectionId, err instanceof Error ? err.message : String(err));
  }
}
