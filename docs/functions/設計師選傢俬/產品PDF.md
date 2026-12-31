# 產品PDF

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/designer/pdf` |
| 一級選單 | 設計師選傢俬 → 產品PDF |
| 主要檔案 | `src/components/dashboard/DesignerPdfView.tsx`、`src/lib/designerCatalogs.ts`、`src/components/dashboard/FurnitureSearchView.tsx`、`src/components/dashboard/SourcePageDialog.tsx`、`src/lib/sourcePage.ts`、`src/lib/productSearch.ts`、`src/components/dashboard/AppShell.tsx`、`src/components/dashboard/navConfig.ts`、`supabase/functions/source-page/index.ts` |

---

## 1. 角色與權限

- 進入：必須登入。`NAV_CONFIG` 的「設計師選傢俬 → 產品PDF」沒有 `adminOnly` / `visibleTo`，所有進入後台外殼的 staff／admin 都看到選單；`client`、`quote_share` 訪客被 `clientOnly` 導向客戶專區，`supplier` 只會見到供應商專區，未登入顯示 `LoginView`。
- 後端授權：列表經 `fds_designer_catalogs` RPC，要求 `bwf_has_role(['admin','uploader','pm','designer'])`；其他 active profile 角色會得 `permission_denied`，前端 toast「讀取產品 PDF 失敗」並以「沒有權限（只限公司職員）」作說明。
- 開啟原文：`fds_designer_catalogs` 回傳的 `can_open_source` 只對 admin／uploader 為 true；`SourcePageDialog` → edge function `supabase-functions-source-page`（404 時 fallback `source-page`）亦只允許 admin／uploader（`SOURCE_ROLES`），並由 `fds_source_page_context` 再檢查角色及文件與產品的關聯（`source_not_linked`）。pm／designer 只看到文件標題、頁碼等文字，沒有「開原文」按鈕，列表尾亦顯示「原文只限管理員與上載同事開啟」。
- 內嵌的 `FurnitureSearchView` 沿用相同 RPC 角色限制（admin／uploader／pm／designer）；詳情頁成本、供應商報價與模型管理只對 admin／uploader 開放。
- 本頁沒有審批流程；沒有上載、刪除或修改 PDF 的操作。

---

## 2. 功能說明（現狀）

- 列表：`DesignerPdfView` 呼叫 `fds_designer_catalogs({ p_query, p_factory, p_doc_type })`，回傳最多 200 份 `supplier_documents`，按 `created_at DESC`；每列顯示 PDF 名稱、廠家、類型（圖冊／報價 PDF）、狀態、頁數、產品數量，並預覽前 4 個分段標題。狀態對照：`uploaded` 已上載、`parsing` 解析中（有進度百分比）、`review` 待審、`ready` 可瀏覽、`failed` 分析失敗。
- 篩選：
  - 關鍵字（300ms debounce）：比對文件 `title`、`factory_name` 及 `supplier_document_segments.title`（大小寫不敏感、LIKE），不是 PDF 全文搜尋。
  - 廠家下拉：選項來自 RPC 回傳的 `factories`（所有 `supplier_documents` 去重廠家名）；可選全部廠家。
  - 類型按鈕：全部 PDF、圖冊（`doc_type = 'catalog'`）、報價 PDF（`doc_type = 'quote'`）。
- 自動刷新：若列表中有任何文件狀態為 `uploaded` 或 `parsing`，每 5 秒重新呼叫 RPC 一次；沒有手動刷新按鈕。依賴條件（關鍵字、廠家、類型）改變或元件卸載時清除 timer。
- 選取文件後的詳情檢視：
  - 頁首顯示返回「全部 PDF」、標題、廠家、類型、頁數、產品數量；下方以 chips 顯示全部分段（頁碼範圍 + 分段標題，`kind` 對照：封面／目錄／產品／報價表／條款／其他）。
  - 內嵌 `<FurnitureSearchView documentId={selected.id} />`，以 `p_document_id` 只列經 `product_source_refs` 連到該 PDF 的產品；此模式不顯示以圖搜款與圖片索引按鈕，點卡片在本地開詳情，不改 URL。
  - `list.can_open_source` 為 true 時顯示「開原文」；開啟 `SourcePageDialog`，頁碼取第一個 `kind = 'product'` 分段的 `start_page`，沒有產品分段則取第一個分段，再沒有則第 1 頁。Dialog 經 source-page edge 取得簽名 URL，本地以 pdf.js 把該頁畫成 JPEG，並以 bbox 標出產品位置。
- PDF 產生／下載：本頁沒有 PDF 下載、匯出或產生按鈕，也不建立新 PDF。PDF 本身是已存在的供應商文件（`supplier_documents`，由其他上載／AI 解析流程建立，`source` 為 `upload` 或 `ai_processor`）；本頁只讀取文件清單、狀態、分段與其連結的產品。文件經解析後由 `product_source_refs` 連到產品，`product_count` 與內嵌搜尋才會有資料。
- 失敗分支：讀取列表失敗 toast「讀取產品 PDF 失敗」；沒有符合文件時顯示空狀態「沒有符合的產品 PDF」；開啟原文失敗 toast「無法開啟原文」（`permission_denied` → 沒有權限、`source_not_linked` → 這份文件沒有連到此產品、`document_not_found` → 找不到原文）並自動關閉對話框；內嵌搜尋／詳情失敗沿用 `FurnitureSearchView` 的 toast。

---

## 3. 流程

```
進入 /fds/designer/pdf
  → DesignerPdfView 呼叫 fds_designer_catalogs(p_query, p_factory, p_doc_type)
  → 列表顯示文件（最多 200 份，created_at DESC）；關鍵字 300ms debounce
  → 有任何 uploaded／parsing 文件 → 每 5 秒重查；否則不輪詢
  → 點一份 PDF → 顯示分段 chips + 內嵌 FurnitureSearchView(documentId)
  → 點產品卡 → 本地開 ProductDetailPage（fds_product_detail，不改 URL）
  → admin／uploader 按「開原文」→ supabase-functions-source-page（fallback source-page）
  → edge 驗角色 → fds_source_page_context 驗文件與產品關聯 → 簽 300 秒 URL → 本地 pdf.js 畫頁
失敗分支：RPC 失敗 → toast「讀取產品 PDF 失敗」；原文失敗 → toast「無法開啟原文」並關閉；沒有文件 → 空狀態
```

```
PDF 來源（不在本頁操作）
  → supplier_documents 由其他上載／AI 流程建立，狀態值：uploaded／parsing／review／ready／failed
  → 解析 worker 更新 processing_jobs.progress；RPC 以處理中 job 的平均 progress 回 parsing_progress（拆分文件按子文件平均）
  → 產品與文件建立 product_source_refs 後，product_count 增加，內嵌搜尋的 p_document_id 才能命中
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `fds_designer_catalogs` | 列表 RPC；參數 `p_query`、`p_factory`、`p_doc_type`；回 `can_open_source`、`factories`、`items`（最多 200 份） |
| `items[].id` / `title` / `factory_name` | 文件 id、名稱、廠家；內嵌搜尋以 `id` 作 `p_document_id` |
| `items[].doc_type` / `status` | `catalog` 圖冊、`quote` 報價 PDF；狀態 uploaded／parsing／review／ready／failed |
| `items[].page_count` / `parsing_progress` / `product_count` | 頁數、解析進度（0–1）、以 `product_source_refs` 去重產品數 |
| `items[].segments[]` | 分段 `seq`、`start_page`、`end_page`、`kind`、`title`，按 `seq` 排序 |
| `supplier_documents` | `factory_name`、`doc_type`、`title`、`status`、`page_count`、`parent_document_id`、`part_count` 等；RLS 只允許 admin／uploader 直讀 |
| `supplier_document_segments` | 文件分段（頁碼範圍、類型、標題）；關鍵字亦搜尋分段標題 |
| `processing_jobs` | 解析任務；RPC 取最新一筆 `job_type = 'parse_pdf'` 的 `progress` 計百分比 |
| `product_source_refs` | 產品↔文件關聯；`product_count` 與 `p_document_id` 過濾都靠它 |
| `fds_search_products` | 內嵌搜尋 RPC；本頁帶 `p_document_id`，依產品與文件關聯過濾 |
| `supabase-functions-source-page` | edge slug；404 fallback `source-page`；角色限 admin／uploader；簽 `supplier-documents` 的 300 秒 URL |
| `fds_source_page_context` | 原文 RPC；驗角色與文件／產品關聯，回 storage path、頁碼、bbox |
| `SourcePageDialog` / `renderSourcePage` | 原文顯示元件；以 pdf.js 把指定頁畫成 JPEG 並疊加 bbox 框 |

---

## 5. 已知限制 / 【未實現】

- 本頁沒有 PDF 下載、匯出或 PDF 產生功能，也沒有上載入口；只列取、篩選、檢視既有供應商文件及其產品。
- 清單最多 200 份、按建立時間倒序，沒有分頁、日期或狀態篩選、沒有排序選項；搜尋只比對標題、廠家與分段標題，不搜尋 PDF 內文。
- 自動刷新只在文件狀態為 uploaded／parsing 時啟動；review／ready／failed 不會自動更新，需重新整理或改動篩選再查。
- 「開原文」只對 admin／uploader；一般用戶只能看到文字與來源，無法打開原始 PDF；Dialog 只開第一個產品分段頁，不是每件產品各自的頁碼（產品卡內的來源連結才按個別產品頁碼）。
- 內嵌搜尋不提供以圖搜款，點卡片不改 URL，沒有可分享的產品詳情連結。
- 列表的廠家選項包含所有供應商文件（含未連結任何產品的文件），不限於目前篩選結果。
- 【未實現】目前原始碼未見相關規劃的新功能。

---

## 6. 相關 plans（可選）

- `docs/prd/設計師選傢俬-PRD.md`
