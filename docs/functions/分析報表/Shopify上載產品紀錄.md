# Shopify 上載產品紀錄

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/reports/upload-log`、`/reports/upload-product-log`、`/settings/upload-product-log` |
| 一級選單 | 分析報表 → Shopify 上載產品紀錄（限 admin） |
| 主要檔案 | `src/components/dashboard/admin/UploadProductLogView.tsx`、`src/lib/uploadLogReport.ts`、`src/lib/uploadLog.ts`、`src/lib/uploadLogUserDisplay.ts`、`src/lib/uploadLogReportHtml.ts`、`src/lib/uploadLogReportText.ts`、`supabase/functions/send-upload-log-report-email/index.ts` |

---

## 1. 角色與權限

- **只限 admin 進入**：`navConfig.ts` 的「分析報表 → Shopify 上載產品紀錄」設 `adminOnly: true`，`ADMIN_ONLY_VIEWS` 同時包含 legacy `upload-product-log` 及 sitemap `fds2-report-upload-log`。`isAdminOnlyView` 為真，非 admin 在側欄看不到；`AppShell` 的守衛（`!roleLoading && !clientOnly && !isAdmin && isAdminOnlyView`）會把非 admin 的 currentView 改為 `fds2-admin-shopify`，即導向 `/fds/settings/shopify-categories`。
- **路由**：
  - `/fds/reports/upload-log` → `fds2-report-upload-log` → `implementedPage` → legacy `upload-product-log` → `UploadProductLogView`。
  - `/reports/upload-product-log` → `VIEW_BY_PATH` 直接對應 `upload-product-log`。
  - `/settings/upload-product-log`（舊設定路徑）→ `appViewFromPath` 特例回 `upload-product-log`；`AppShell` 的 `/settings` 前綴與守衛會把非 admin 帶到 shopify-categories，admin 則開同一 view。
- **帳號類型**：`clientOnly`（client、portal、`quote_share` 訪客）限制在客戶專區；`supplier` 只可進 `/fds/supplier`。admin 以外的員工原則上不能停留在此頁。
- **後端授權**：
  - 寄報告的 edge `send-upload-log-report-email` 允許 **admin、uploader、pm** 的已登入 JWT，或 pg_cron／worker 的 `x-worker-secret`（經 RPC `fds_worker_verify_secret`）；不是只限 admin。缺 JWT 回 401，角色不符回 403 `permission_denied`。
  - `upload_log` 表的 RLS policy 為 `FOR ALL TO authenticated USING (true) WITH CHECK (true)`，即任何已登入用戶都可讀寫；頁面的 admin-only 只是介面與 AppShell 守衛，不是資料表層限制。
  - `email_notification_logs` 只開 admin select（RLS）；寫入由 edge 以 service role 做。
  - 介面隱藏與後端授權不一致：非 admin 仍可直接呼叫 edge（若其角色是 uploader／pm）或查 `upload_log`。以實際部署的 RLS 為準。
- **操作**：頁面是唯讀紀錄＋重新整理＋「發送測試電郵」；沒有審批、沒有上載產品功能。

---

## 2. 功能說明（現狀）

- **載入**：`fetchUploadLogReport(30)` 取最近 30 日；初次顯示「載入紀錄中…」；之後每 60 分鐘 `setInterval` 靜默刷新，頁面時鐘每秒更新（顯示香港時間）。右上「重新整理」以 spinner 靜默重載；「最近 30 日 · 香港時間 …」標題列。
- **日期瀏覽**：`selectedDate` 預設 `todayHk`；Select 列出 `dailyRows` 的日期（格式 `YYYY/MM/DD`，今日加「（今天）」）；左右箭頭切換較早／較近日期（邊界停用）；切換日期或按「單日／全部日期」；「全部日期」把當前行當天與全部 30 日列表一次顯示（每日一個區塊與日期標題）。無資料時 EmptyState「尚無 Shopify 上載產品紀錄」。
- **每日階段表**：四階段固定順序 `copywriting` 產品文案、`product_info` 產品信息、`furniture_group_check` 傢俬組檢查、`ready_to_publish` 準備上載。每列：
  - 「產品目前停留」：**只有今日**才顯示即時待處理件數，其他日期顯示「—」。
  - 「今日已處理」／「當日已處理」：該日該階段完成件數（`completedCount`），下方按操作者列出件數（降冪）。
  - 今日區塊另顯示「已上載shopify 產品：N」（`publishedShopifyCount`）。
- **已發佈分類**：頁面底部「按一級／二級分類（目前件數）」卡片（僅在有資料時渲染）；一級可展開／收合二級，預設全部展開；顯示各層件數與總數。資料來自 `shopify_published_category_counts` RPC（`shopify_products.status='active' AND configurable IS NULL`，`product_type` 以 `' / '` 拆一級／二級，空白歸「未分類」）；RPC 失敗時退回分頁掃 `shopify_products`（status=active、configurable is null）再自行分組；排序依 `product_category.sort_order`，未分類最後，其餘按名稱 zh-Hant。
- **已完成口徑**：
  - 產品文案 `copywriting`：只計 `action='submit'`；同一 `product_id` 只計**最後一次提交**（跨 30 日全部紀錄），歸屬該次提交的日期與操作者；退回後由他人重提會改計最後一次。
  - 產品信息 `product_info`：只計 `action='complete'`。
  - 傢俬組檢查：`action='save'` 或 `add_to_ready`。
  - 準備上載：`action='upload'`。
  - 以「香港日期 ＋ 階段 ＋ 操作者 ＋ product_id」去重計件；`rts_id` 只寫入不計數。
- **歷史補齊**：若 30 日視窗內 `upload_log` 沒有覆蓋某日某階段某產品，會用工作流時間戳補列並以「歷史紀錄」顯示：`products.copy_done_at`（copywriting submit）、`ready_to_shopify.info_completed_at ?? imported_at`（product_info complete）、`checked_edited_at`（fg save）、`ready_to_publish_at`（fg add_to_ready）、`furniture_group_checked=true` 的時間（fg add_to_ready）、`products.synced_at`（有 `shopify_product_id`；同時補 fg add_to_ready 與 ready upload）。
- **操作者顯示**：`upload_log.user_name` 若是電郵、等於 user_email、空白、或「歷史紀錄／未知用戶」，會以 `user_id` → PMS staff 反查，再以產品 `editor_staff_id ?? creator_staff_id` 反查（但 copywriting 與 product_info **永不**用 editor_staff_id）；找不到顯示「（無用戶紀錄）」。`uploadLogUserDisplay.ts` 對共用管理帳號附加登入電郵（如別名對照），便於按登入查找。
- **待處理數**：RPC `get_publish_rts_count`（`copywriting`、`product-info`）、`get_fg_check_count`、`get_ready_to_publish_count`（皆帶 null 篩選）；失敗或無資料回 0（不會令頁面報錯）。
- **偵測失敗**：`fetchAllPages` 個別分頁失敗只 `console.warn` 後停止該來源，報表可能部分缺漏但不整體失敗；主 `fetchUploadLogReport` 若 throw 會顯示紅色錯誤區；`fetchProductStaffMap` 失敗只 warn。無 report 且非載入中時不渲染主體。
- **發送測試電郵**：右上按鈕呼叫 `invokeWithUserJwt('send-upload-log-report-email', { test: true })`（注意 slug 無前綴）。成功顯示綠色「測試電郵已發送至 …」（edge 回傳 `to`）；失敗／`recipient_not_allowed`／`permission_denied` 等顯示紅色訊息。按鈕期間顯示 spinner。**頁面沒有收件人輸入**，使用 edge 的預設收件人（`UPLOAD_LOG_REPORT_TO_EMAIL` 環境變數或內建歷史預設值）；無日期選擇、無轉寄、無逐日重發按鈕。
- **郵件格式與紀錄**：`uploadLogReportHtml.ts`、`uploadLogReportText.ts` 產生 HTML／純文字（保留階段表欄位對齊），可選全部日期或只今日；edge 內另有 server 版同邏輯。subject 為「Shopify 上載產品紀錄 YYYY/MM/DD（香港時間）」，測試信由共用 `formatInternalEmailSubject` 加測試標示。寄送成功／失敗寫 `email_notification_logs`（`notification_type='upload_log_report'`，payload 含 test、to、forward_to、include_all_dates、day_count），有 `resend_of` 欄可記錄重發來源。
- **Edge 可用但頁面未使用參數**：`to`、`forward_to`（在郵件前加「請轉寄」提示與主旨後綴）、`include_all_dates`、`preview_only`（只回主旨／文字／HTML，不寄）、`day_count`（1–30，預設 30）、`resend_of`。收件人必須是預設收件人或 `platform_user_profiles.active=true` 的電郵，否則 403 `recipient_not_allowed`；預設收件人格式無效回 500。寄信供應商：有 `RESEND_API_KEY` 用 Resend，否則用 Gmail SMTP（`GMAIL_SMTP_USER`／`GMAIL_SMTP_APP_PASSWORD` 或 `SMTP_USER`／`SMTP_PASS`）；`UPLOAD_LOG_REPORT_FROM_EMAIL` 可覆寫寄件者。
- **排程現狀**：歷史上 migration `20250710_schedule_upload_log_report_email_cron.sql` 曾建立 pg_cron `upload-log-report-daily-email`（UTC `0 10 * * *`＝香港 18:00，body `include_all_dates:false`）；`20250710_unschedule_upload_log_report_email_cron.sql` 已將其 unschedule（註解：requested 2026-07-10）。`fds_notification_rules` 的 `upload_log_report` 規則 `cron_job_name` 為 null、說明「於需要時手動觸發或從紀錄頁重發（目前未掛載 pg_cron）」。因此**目前沒有每日定時寄送**；頁面文案「每日 18:00 電郵摘要」為舊文案，實際不發。

---

## 3. 流程

```
開啟 /fds/reports/upload-log（或 /reports/upload-product-log、/settings/upload-product-log）
  → AppShell 解析 view = upload-product-log
  → 非 admin：被導向 /fds/settings/shopify-categories（client/supplier 另按客戶／供應商規則）
  → admin：渲染 UploadProductLogView
  → fetchUploadLogReport(30)
      fetchAllPages(upload_log，logged_at >= now-30d，logged_at 降冪)
      分頁失敗 → warn 並停止該來源（部分資料）
      建立 covered（日期+階段+產品）→ 補歷史時間戳（products／ready_to_shopify／synced_at）
      → 解析操作者（PMS staff、editor/creator）→ copywriting 只保留每產品最後一次 submit
      → 計算 pending（4 個 RPC）＋published（RPC，失敗回退掃 shopify_products）
      → buildDailyRows（最近 30 個香港日期）＋分類統計
      失敗 → 紅字錯誤；成功 → 表格與分類卡片
  → 每 60 分鐘靜默重載；「重新整理」即時重載；切換日期／單日／全部日期只在前端

按「發送測試電郵」
  → invokeWithUserJwt('send-upload-log-report-email', { test: true })
  → edge：驗 JWT 或 x-worker-secret → 角色 admin/uploader/pm
  → 檢查預設收件人格式 → 載入允許收件人（預設＋active profiles）
  → 產生今日（未帶 include_all_dates）HTML／text → Resend 或 Gmail SMTP
  → 成功：寫 email_notification_logs(status success) → 回 {ok,to,…} → 頁面綠字
  → 失敗：寫 email_notification_logs(status failed) → 回 500 或 401/403 → 頁面紅字
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `upload_log` | `id`、`product_id`（FK products，ON DELETE SET NULL）、`rts_id`、`stage`（check copywriting／product_info／furniture_group_check／ready_to_publish）、`action`（check submit／save／complete／add_to_ready／upload）、`user_id`、`user_email`、`user_name`、`logged_at`；寫入由 `src/lib/uploadLog.ts` 的 `writeUploadLog`／`writeUploadLogBatch`（fire-and-forget，失敗只 warn） |
| `products` | `copy_done`、`copy_done_at`（歷史 copywriting）；`synced_at`、`shopify_product_id`（歷史 fg add_to_ready 與 ready upload）；`editor_staff_id`、`creator_staff_id`（操作者反查，copywriting／product_info 不用）；`id`、`title` |
| `ready_to_shopify` | `info_done`、`info_completed_at`、`imported_at`（歷史 product_info）；`checked_edited_at`（歷史 fg save）；`ready_to_publish_at`、`furniture_group_checked`（歷史 fg add_to_ready）；`product_id` |
| `shopify_products` | `status='active'`、`configurable IS NULL`、`product_type`（「L1 / L2」）用於已發佈總數與分類；`vendor` 用於廠家報告 |
| `product_category` | `level1`、`level2`、`sort_order` 決定分類排序 |
| RPC | `get_publish_rts_count(p_stage)`、`get_fg_check_count`、`get_ready_to_publish_count`、`shopify_published_category_counts`（後者優先，RPC 失敗時退回分頁掃 shopify_products） |
| `src/lib/uploadLogReport.ts` | `fetchUploadLogReport(dayCount=30)`、`UPLOAD_LOG_STAGES`、`STAGE_LABELS`、`UPLOAD_LOG_REPORT_FOOTNOTE`、`formatHkDateLabel`、`formatHkDateTime`；比對期間以下拉 `logged_at >= startIso`（`startDate - dayCount` 的 ISO） |
| `email_notification_logs` | `recipient`、`notification_type='upload_log_report'`、`status` success／failed、`error_message`、`provider`、`message_id`、`payload`（test、to、forward_to、include_all_dates、day_count）、`resend_of`（重發來源 uuid）；service role insert，admin select |
| `fds_notification_rules` | rule_key `upload_log_report`：name、description、cron_job_name（null）、schedule_label「手動觸發／重發」、is_active、send_email、recipients（預設收件人清單）、template_preview；RLS admin 可讀寫 |
| `platform_user_profiles` | edge 寄件前取 `active=true` 的 email 作允許收件人白名單 |
| Edge Function | slug `send-upload-log-report-email`（無前綴）；參數 test、to、forward_to、include_all_dates、preview_only、day_count、resend_of；RLS／角色見第 1 節 |
| 舊 cron migration | `20250710_schedule_upload_log_report_email_cron.sql` 建立 `upload-log-report-daily-email`；`20250710_unschedule_upload_log_report_email_cron.sql` 已移除 |
| PMS staff | `resolvePmsStaffByIds`／`resolvePmsStaffByAuthUserIds`／`fetchPmsStaffName` 用於操作者姓名解析 |

---

## 5. 已知限制 / 【未實現】

- **舊文案**：頁面顯示「每小時自動更新 · 每日 18:00 電郵摘要」，但每日 18:00 的 pg_cron job 已由 migration unschedule；`fds_notification_rules` 的 `upload_log_report` 亦無 cron。目前只有每 60 分鐘的前端靜默重載與手動「發送測試電郵」。
- **沒有逐日重發 UI**：edge 已支援 `resend_of`、`forward_to`、`to`、`include_all_dates`、`preview_only`、`day_count`，但頁面只送 `{test:true}` 給預設收件人；沒有選擇收件人、轉寄對象、日期範圍或重發紀錄的功能。`email_notification_logs.resend_of` 在本頁呼叫下不會有值。
- **資料表權限**：`upload_log` RLS 對所有已登入用戶放行（ALL, true），admin-only 只是前端與 AppShell；edge 允許 admin／uploader／pm，與頁面 admin-only 不一致。
- **30 日視窗**：只查最近 30 日 `upload_log`／歷史時間戳；更早紀錄無法在頁面查看，也沒有自訂日期範圍。
- **歷史補齊與操作者**：沒有 upload_log 的工作流時間戳以「歷史紀錄」顯示；`products.editor_staff_id`／`creator_staff_id` 只作姓名反查，copywriting 與 product_info 不會用 editor_staff_id 歸屬，缺失時顯示「（無用戶紀錄）」；`copywriting` 每次提交都會覆蓋前一次歸屬（只計最後一次）。
- **分頁失敗會靜默截斷**：`fetchAllPages` 某批失敗只 warn 並停止該來源，畫面可能少數而無提示；RPC 待處理數失敗顯示 0。
- **分類依賴 `product_type` 字串**：以 `' / '` 拆分，格式不符會落入一級整段或「未分類」；`shopify_published_category_counts` RPC 失敗才退回掃表，較慢。
- **寄件相依外部設定**：Resend key 或 Gmail SMTP 憑證未設定時回 500；允許收件人只限預設與 active profile 電郵；`UPLOAD_LOG_REPORT_TO_EMAIL` 無效會令所有寄送 500。
- 目前原始碼未見相關規劃的新功能。

---

## 6. 相關 plans（可選）

- 無。
