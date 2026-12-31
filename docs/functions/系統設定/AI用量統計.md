# AI用量統計

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/settings/usage` |
| 一級選單 | 系統設定 → AI用量統計（限 admin） |
| 主要檔案 | `src/components/dashboard/admin/UsageStatsView.tsx`、`src/lib/aiUsage.ts`、`supabase/migrations/20261024113000_ai_usage_logs.sql`、`supabase/functions/_shared/usageLog.ts`、`supabase/functions/gemini-proxy/index.ts` |

---

## 1. 角色與權限

- 僅系統管理員：`navConfig.ts`「AI用量統計」`adminOnly: true`，`fds2-admin-usage` 列入 `ADMIN_ONLY_VIEWS`；`AppShell` 非 admin（且非 clientOnly）導回 `/fds/settings/shopify-categories`，該 view 的渲染分支沒有額外 `isAdmin` 判斷，直接輸出元件。
- 後端 RLS：`ai_usage_logs` 與 `processing_jobs` 都只允許 admin／uploader 讀取（policy `bwf_has_role(array['admin','uploader'])`）；寫入只靠 service_role。因此非 admin 直接查詢會因 RLS 拿不到資料。
- 頁面沒有 RPC、沒有匯出／寫入操作；錯誤框提示「用量屬商業資料，只有 admin / uploader 角色可以查看」。

---

## 2. 功能說明（現狀）

- **資料來源（兩個查詢並行）**：
  - `ai_usage_logs`：`fetchAiUsageLogs(limit=500)` 只選 `id, created_at, source, feature, model, prompt_tokens, output_tokens, total_tokens`，條件 `created_at >= 本月 1 日`（以瀏覽器本地時間的月初轉 ISO），`created_at` 新到舊，最多 500 筆。
  - `processing_jobs`：`fetchUsageJobs(limit=1000)` 只取 `job_type in ('generate_tripo','parse_pdf')` 且 `status='succeeded'`，`created_at` 新到舊，最多 1000 筆（**查詢未限制月份**，但多數統計再按月過濾）。
- **寫入來源**：各 Edge Function 經 `supabase/functions/_shared/usageLog.ts` 的 `logAiUsage()` 用 service_role 寫入 `ai_usage_logs`（`source`、`feature`、`model`、`user_id`、`user_email`、token 數、`meta`），屬 best-effort，寫入失敗只 `console.warn` 不影響主請求。會寫入的來源包含 `gemini-proxy`、`gemini-excel-catalog`、`gemini-pdf-catalog`、`visual-match-images`、`generate-quote-reference-image`、`generate-furniture-model`、`search-by-image`、`embed-products` 等。
- **Gemini／xAI fallback**：`gemini-proxy` 遇 Gemini 429／5xx／逾時且設了 `XAI_API_KEY` 時改用 xAI Grok 完成同一請求，回應維持 Gemini 形狀，並以 `source='gemini-proxy'`、`model=<xAI 模型>`、`meta={ fallback: "xai", geminiStatus, geminiModel }` 記錄用量；正常 Gemini 回應則記 `model=<Gemini 模型>`。本頁只顯示 model 欄，不顯示 `meta`，所以 fallback 呼叫會以 xAI 模型名出現在 Gemini Proxy 來源列。
- **合併用量列表**：`ai_usage_logs` 每列轉為 kind=token，項目文字為 `來源標籤 · feature`（對照表含 gemini-proxy、Excel 目錄識別、PDF 目錄識別、圖片配對、報價參考圖生成、傢俬模型分析、圖片搜尋嵌入、產品嵌入索引，未知 source 直接顯示原名），顯示輸入／輸出 token，消耗欄為 `total_tokens`。`processing_jobs`：`generate_tripo` 轉為 kind=tripo，項目顯示 `payload.product_id`（截前 13 字元）或 job id，模型 `Tripo 3D`，消耗為 `result.credits_consumed`；其他（`parse_pdf`）轉為 kind=token，項目「文件解析（PDF）」，模型 `Grok OCR + Gemini`，消耗為 `tokens`。合併後過濾掉消耗 ≤0 的非 token 列，按時間（jobs 用 `finished_at ?? created_at`）新到舊排序；頁面標題顯示「用量列表（本月 N 筆）」，但 jobs 部分實際是最近 succeeded 記錄。
- **KPI**：本月 Token 總量＝(本月 logs 的 `total_tokens` 合計)＋(本月 `parse_pdf` jobs 的 `tokens` 合計)；本月 AI 呼叫次數＝logs 筆數＋本月 `parse_pdf` jobs 筆數；Tripo 點數消耗＝**全部** `generate_tripo` jobs 的 `credits_consumed` 合計；Tripo 成功次數＝全部 succeeded `generate_tripo` jobs 筆數（查詢已限定 succeeded）。
- **篩選／匯出**：頁面**沒有**日期、模型、功能篩選，也**沒有**匯出；只有頁頭「重新載入」按鈕重新抓取兩張表。篩選與圖表皆無。

---

## 3. 流程

```
Edge Function 呼叫 AI（或 parse_pdf／generate_tripo 寫 processing_jobs）
  → logAiUsage() best-effort 寫 ai_usage_logs（失敗只 warn）
管理員開啟 系統設定 → AI用量統計（非 admin 導回 shopify-categories）
  → 並行查 ai_usage_logs（本月、最多 500）與 processing_jobs（succeeded、最多 1000）
  → 任一查詢錯誤：顯示「無法讀取用量資料：…」，不顯示統計
  → 成功：算 4 張 KPI 卡 → 合併排序用量列表 → 顯示空狀態或明細
  → 重新載入
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `ai_usage_logs` | AI 逐次用量表：source、feature、model、user_id、user_email、prompt_tokens、output_tokens、total_tokens、meta、created_at |
| `ai_usage_logs.meta` | Edge 寫入的附加資訊（如 xAI fallback），頁面未顯示 |
| `processing_jobs.tokens` | `parse_pdf` 文件解析 token，計入本月 Token 與呼叫次數 |
| `processing_jobs.result.credits_consumed` | `generate_tripo` 消耗點數 |
| `processing_jobs.status` / `job_type` | 只取 succeeded 的 generate_tripo／parse_pdf |
| `logAiUsage()` | Edge 共用寫入函式，service_role、best-effort |
| `gemini-proxy` | 主要 Gemini 入口，429／5xx／逾時轉 xAI Grok fallback |
| `fetchAiUsageLogs(500)` / `fetchUsageJobs(1000)` | 前端兩個 RLS 直查函式與上限 |
| RLS policy `admin, uploader` | 兩張表只允許 admin／uploader 讀取 |

---

## 5. 已知限制 / 【未實現】

- 沒有日期、模型、功能篩選與匯出；也沒有圖表，只是一個合併列表與四張 KPI。
- 列表與統計受抓取上限影響：`ai_usage_logs` 最多 500 筆、`processing_jobs` 最多 1000 筆，超額月份的 KPI 會低估。
- 頁面文案稱「統計範圍為本月」，但 `processing_jobs` 查詢未按月過濾：Tripo 兩張 KPI 與用量列表的 Tripo／解析列包含歷史 succeeded 記錄，與「本月」文案不一致；合併列表也標成「本月 N 筆」。
- `monthTokens`／`monthAiCalls` 的 logs 部分用瀏覽器本地時間月初，與資料庫香港時間可能有時區誤差。
- Tripo 已停用（`generate_tripo` 新任務被 migration 阻擋），頁面仍統計歷史 succeeded 的 Tripo 點數與次數。
- 文件解析 token 來源是 `processing_jobs.tokens`，非逐次 Gemini 呼叫；xAI OCR 的 token 未拆分。
- 沒有成本金額顯示（查詢雖取 `cost_actual` 但未使用），也不區分 Gemini／xAI 用量。
- 目前原始碼未見此頁的新功能規劃。

---

## 6. 相關 plans（可選）

- `docs/prd/FDS-2.1-技術架構.md`
