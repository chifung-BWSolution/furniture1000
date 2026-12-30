#!/usr/bin/env node
/**
 * Best-effort insert into Furniture public.api_mcp_call_logs.
 * Used by developer scripts (migration apply, PMS 對照). Never throws to caller
 * unless --strict is passed.
 *
 * Env: SUPABASE_ACCESS_TOKEN, optional FDS_SUPABASE_URL (defaults to production).
 */
const PROD_REF = 'riaubhtruisbwdlwjzur';

export async function recordApiMcpCall({
  token,
  connectionId,
  actor,
  action,
  status = '成功',
  meta = null,
} = {}) {
  if (!token || !connectionId) return false;
  const sql = `
    insert into public.api_mcp_call_logs (connection_id, actor, action, status, meta)
    values (
      ${literal(connectionId)},
      ${literal(actor || '系統')},
      ${literal(action || '呼叫')},
      ${literal(status === '失敗' ? '失敗' : '成功')},
      ${meta == null ? 'null' : `${literal(JSON.stringify(meta))}::jsonb`}
    );
  `;
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  return res.ok;
}

function literal(value) {
  return `'${String(value).replace(/'/g, "''").slice(0, 500)}'`;
}

const isDirect = process.argv[1] && process.argv[1].endsWith('record-api-mcp-call.mjs');
if (isDirect) {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const [, , connectionId, action, status] = process.argv;
  const ok = await recordApiMcpCall({
    token,
    connectionId,
    actor: '開發腳本',
    action: action || '手動紀錄',
    status: status === '失敗' ? '失敗' : '成功',
  });
  if (!ok) {
    console.error('record-api-mcp-call failed');
    process.exit(process.argv.includes('--strict') ? 1 : 0);
  }
}
