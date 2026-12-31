# API + MCP 連接

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/settings/api-mcp-connections` |
| 一級選單 | 系統設定 → API + MCP 連接（限 admin） |
| 主要檔案 | `src/components/dashboard/admin/ApiMcpConnectionsView.tsx`、`src/data/apiMcpConnectionsData.ts`、`supabase/migrations/20261230160000_api_mcp_connection_governance.sql`、`supabase/migrations/20261230161000_api_mcp_missing_logs.sql` |

---

## 1. 角色與權限

- 僅系統管理員：`navConfig.ts`「API + MCP 連接」`adminOnly: true`，`fds2-admin-api-mcp` 列入 `ADMIN_ONLY_VIEWS`；`AppShell` 非 admin 導回 `/fds/settings/shopify-categories`，渲染分支只在 `isAdmin` 時輸出元件。
- 後端統計 RPC `get_api_mcp_connection_stats()` 內檢查 `current_user`／`auth.role()` 為 service_role，或 `public.bwf_has_role(array['admin'])`，否則 `permission denied: admin only`；函式已 revoke public／anon，只授權 authenticated、service_role。
- `api_mcp_connection_settings` 啟用 RLS，select／insert／update policy 都要求 `bwf_has_role(array['admin'])`；頁面直接以使用者 JWT 讀寫，沒有額外 RPC。
- `api_mcp_call_logs` 完全禁止 public／anon／authenticated，只授權 service_role 讀寫；頁面透過 security definer 的統計 RPC 讀取。
- 所有密鑰只在後端 Edge／環境變數，頁面只顯示環境變數**名稱**，不顯示明文。

---

## 2. 功能說明（現狀）

- **連線清單**：`apiMcpConnectionsData.ts` 的 `UNIFIED_CONNECTIONS` 共 22 條，分為 MCP 開發通道 3 條、對外 API（outbound）13 條、對內端點（inbound）6 條：
  - **MCP 開發通道**：Supabase MCP（正式庫）、Supabase Branch（FDS 2.0 開發分支）、PMS v3 關聯專案（正式／QMS_dev）。
  - **對外 API**：Google Gemini、xAI Grok（備援／OCR／生圖）、Resend SMTP／Gmail SMTP 備援、自架 WhatsApp Bridge、Google Cloud Translation、Canva AI、Gamma、Asana、Shopify Admin、PMS v3 Supabase 跨庫讀取、Supabase Management、Vercel PDF 拆檔（自建）、Tripo 3D（已停用保留）。
  - **對內端點**：PMS SSO、PMS 跨庫同步接收端點、Windows 本機 SKP Worker 接口、第三方 OAuth 回調端點、每日開發指令記錄寫入端點、內部 pg_cron 背景排程呼叫端點。
- 每條連線的欄位：名稱、方向、類別、用途、Endpoint、認證方式、環境變數名稱清單、關聯函式／模組、呼叫方、風險等級、權限標籤與說明、是否計費、是否外部 AI、影響對象、影響說明。
- **雙視角**：「管理員視角」隱藏 3 條 `direction=mcp` 的開發通道，只顯示 19 條；「開發者視角」顯示全部 22 條，並提供「複製 `.cursor/mcp.json`」與展開範本（範本只用 `${env:SUPABASE_ACCESS_TOKEN}` 佔位，不含明文金鑰）。
- **KPI 卡**（依目前視角清單計算）：高風險連線數（`riskLevel=high`）、按量計費（`billed` 或 `externalAI`）、近 30 天總調用（有統計的連線 `calls_30d` 加總）、暫停或 30 天未調用數。
- **篩選**：搜尋比對名稱、類別、用途、權限標籤、影響對象、Endpoint、呼叫方、環境變數名稱與函式；類別下拉（可搜尋）；快捷篩選「全部／高風險／會扣款或 AI／MCP 開發通道（僅開發者視角）／30 天未調用」；有條件時可清除。空結果顯示「找不到符合條件的 API 連線」。
- **統計載入**：`Promise.all` 呼叫 RPC `get_api_mcp_connection_stats()` 取得每條連線的 `calls_30d`、`last_called_at`、`source_table`、`logs`（最近 5 筆）與查 `api_mcp_connection_settings` 取得治理設定；部分或全部失敗時顯示「部分即時資料載入失敗：…」，目錄仍以靜態資料顯示，未取得統計者狀態為「未接入日誌」。
- **統計口徑**：多數連線由相關業務表近似計算（如 Gemini／xAI 讀 `ai_usage_logs`，Resend 讀 `email_notification_logs`，WhatsApp 讀 `fds_wa_reminders`，Canva 讀 `canva_design_sessions`，Asana 讀 `fds_asana_attachment_sync`，Shopify 讀 `upload_log`，PMS 讀 `fds_pms_category_demand`，Vercel 拆檔／Tripo／pg_cron 讀 `processing_jobs`，PMS SSO 讀 `login_log`，SKP Worker 讀 `fds_skp_device_audit`，指令記錄讀 `bwf_development_command_logs`）；其餘 7 條（Google 翻譯、Gamma、PMS 同步接收、OAuth 回調、三條 Supabase MCP）讀 `api_mcp_call_logs`（只收 service_role 寫入的呼叫紀錄，含歷史 OAuth 回填）。
- **管理設定**（右側 Sheet 詳情）：顯示權限與風險、影響對象、授權到期日（日期輸入，可空）、管理備註（可空）、上次更新時間與操作人；「儲存設定」以 upsert 寫入 `api_mcp_connection_settings`，`updated_by` 取 `auth.getUser()` 的 email（取不到用 `admin`），`updated_at` 由前端設為當下 ISO 時間。清單上的「暫停」先確認再 upsert `status='paused'`，「恢復」upsert `status='active'`，成功後 toast。
- **詳情抽屜**：顯示最近 5 筆真實調用紀錄（操作者、動作、成功／失敗、時間）與資料來源表名；無紀錄時顯示「資料表 X 目前尚無調用紀錄」或「此連線目前尚未接入資料庫審計日誌」。技術細節區塊只顯示 Endpoint／Project Ref、認證方式、Secret／Env Key 名稱與關聯 Edge Functions／模組。

---

## 3. 流程

```
開啟 系統設定 → API + MCP 連接（非 admin 導回 shopify-categories）
  → 平行載入 get_api_mcp_connection_stats() 與 api_mcp_connection_settings
  → 失敗：頁面頂部錯誤條，目錄仍顯示、狀態「未接入日誌」
  → 切換管理員／開發者視角 → 搜尋、類別、快捷篩選 → 查看 KPI 與列表
  → 詳情 → 編輯授權到期日／備註 → 儲存設定（失敗：toast 顯示錯誤訊息）
  → 暫停（確認對話框）→ upsert status=paused；恢復 → status=active
  → 開發者視角：「複製 .cursor/mcp.json」（複製失敗：toast 提示手動複製）
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `UNIFIED_CONNECTIONS` | 靜態連線目錄（22 條），需改程式碼維護 |
| `get_api_mcp_connection_stats()` | 回傳 22 條連線統計 map，admin 或 service_role 限定 |
| `api_mcp_connection_settings` | 治理設定表：connection_id、status（active／paused）、auth_expiry、notes、updated_by、updated_at |
| `api_mcp_call_logs` | 統一呼叫日誌表，只 service_role 可讀寫，connection_id、actor、action、status、meta、created_at |
| `ai_usage_logs` | Gemini／xAI 統計來源 |
| `processing_jobs` | Vercel 拆檔、Tripo、pg_cron 統計來源 |
| `email_notification_logs`、`fds_wa_reminders`、`canva_design_sessions`、`upload_log`、`login_log` 等 | 其餘各連線的業務表統計來源 |
| `MCP_CONFIG_SNIPPET` | `.cursor/mcp.json` 範本，只含 `SUPABASE_ACCESS_TOKEN` 環境變數引用 |
| 環境變數名稱 | 清單邊欄顯示 Secret／Env Key 名稱（如 `XAI_API_KEY`），從不顯示值 |

---

## 5. 已知限制 / 【未實現】

- 連線清單為靜態盤點，不會自動發現新 API／MCP／Edge Function。
- 統計是從業務表或 `api_mcp_call_logs` 推算的「近 30 天」近似值，不是逐次真實呼叫計量；部分連線（如 Supabase Management）以相關表更新次數代表，可能與實際呼叫數有落差。
- 呼叫紀錄只回傳最近 5 筆、每 30 天聚合，無分頁、無日期範圍篩選、無匯出。
- 「暫停／恢復」只寫入 `api_mcp_connection_settings.status` 作治理標記；repo 內未見任何前端或 Edge Function 讀取此欄位去真正阻擋呼叫，屬治理紀錄而非即時停用開關。
- 授權到期日只是提示欄位，不會自動停用或提醒。
- 目前原始碼未見此頁的新功能規劃。

---

## 6. 相關 plans（可選）

- 無。
