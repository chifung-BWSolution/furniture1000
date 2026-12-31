# 廠家目錄與 RFQ 採購

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/factories`、`/fds/factories/:code`、`/products/manufacturer-catalog`、`/manufacturers/:factoryCode`、`/fds/quote/factories`、`/fds/factories/info`、`/fds/factories/upload-pdf`、`/fds/products/factories`、`/fds/products/quote-pdf` |
| 一級選單 | 廠家目錄 → 廠家目錄 |
| 主要檔案 | `src/components/dashboard/ManufacturerDirectoryView.tsx`、`src/components/dashboard/FactoryDetailPage.tsx`、`src/components/dashboard/FactoryCatalogPanel.tsx`、`src/lib/manufacturerDirectory.ts`、`src/lib/supplierDocuments.ts`、`src/lib/supplierCatalog.ts`、`src/lib/factoryNames.ts`、`src/lib/appSectionRoutes.ts`、`src/components/dashboard/AppShell.tsx` |

---

## 1. 角色與權限

- 側欄 `fds2-products-factories`（廠家目錄）沒有 `adminOnly` / `visibleTo`，任何已登入的後台職員都看得到。`AppShell` 沒有為此頁加額外角色守衛；但 `supplier` 角色會被強制留在 `/fds/supplier`，`client` 與 `quote_share` 訪客被鎖在客戶專區。
- 讀取資料的 edge function `supabase-functions-fetch-manufacturer-directory` 以 `bwf_has_role(['admin','uploader','designer','pm'])` 把關；其他角色呼叫會收到 401／403，前端 toast「廠家目錄載入失敗，請重試」。即介面可見性 ≠ 後端可讀性。
- 列表／詳情所有可讀角色都能查看廠家主檔、圖冊與報價單年份。但「上傳圖冊／報價單」、詳情頁「廠家文件」上傳、文件類型切換、取消／重排解析，只限 `admin`／`uploader`（前端 `canManageSupplierDocuments()` 查 `bwf_has_role(['admin','uploader'])`；後端 `fds_supplier_document_*` RPC 同樣斷言）。
- 設計師與 PM 只可看及下載「圖冊」；報價單／價目表 PDF 只限 `admin`／`uploader`。列表資料由 edge 在未授權角色下只回 `catalog_only` 範圍，前端再用 `redactQuotePathsForReadOnly()` 清空報價單 `storagePath`。
- 私有 bucket `supplier-documents`：`storage.objects` 的 select policy 只有 `admin`／`uploader`（另有 `designer`／`pm` 只限 `doc_type='catalog'` 的 policy）；`supplier_documents` 表 RLS 同模式。`openSupplierDocumentPdf()` 對報價單先檢查 `canManageSupplierDocuments()`，失敗拋「沒有權限查看報價單」。
- 簽名 URL：`supplierDocuments.ts` 的 `getSupplierDocumentDownloadUrl()` TTL 300 秒；`supplierCatalog.ts` 的 `openSupplierDocumentPdf()` TTL 60 秒。URL 指向整份原始 PDF（含供應商成本），所以 pm／designer 不應取得。
- 產品搜索／詳情的 `can_open_source` 由 `fds_search_products`、`fds_product_detail` 計算，等於 `bwf_has_role(['admin','uploader'])`；edge `source-page` 的 `SOURCE_ROLES` 也只允許 admin／uploader 產生原始頁簽名 URL。前端據 `can_open_source` 把「開原文」降級為純文字。
- 詳情頁「基本資料」編輯按鈕無角色隱藏，直接 `factories` 表 update；後端授權待確認。Asana 同步與客戶意見新增沒有額外前端角色檢查，由 edge／RLS 決定。

---

## 2. 功能說明（現狀）

### 廠家目錄列表（`/fds/factories`）

- 資料來源：edge `supabase-functions-fetch-manufacturer-directory` 的 `action:'list'`（只回 factories，省去 projects／comments 大 payload），失敗時依次退回裸 slug `fetch-manufacturer-directory` 與不帶 action 的完整 payload；edge 讀 PMS `factories`（`status ilike active`），並用 Furniture RPC `manufacturer_directory_signals` 補充類型、今年是否有報價、圖冊／報價單年份與文件連結。
- 前端快取 60 秒（`loadManufacturerDirectory`）；並行請求共用同一個 inflight Promise；「Refresh」按鈕以 `force:true` 強制重讀。
- 列表不需後端分頁：一次載入全部，瀏覽器過濾；每頁 30 列，有「上一頁／下一頁」。排序為「今年有報價」優先，再按 `display_name` 以 `zh-HK` 排序。
- 搜尋框（名稱、代號、聯絡人、電話、地點、類型、圖冊產品類型）＋四個篩選：類型（傢私／材料／傢私・材料／未分類）、今年報價（有／無）、圖冊（已有／未有）、報價單 PDF（已有／未有）；另有 `filtered / total` 數量 Badge。
- 欄位：廠家名稱、類型、今年報價、圖冊、報價單 PDF、解析狀態、廠家代號、聯絡人、電話、地點、訂單數、加入日期、操作（上傳圖冊/報價單、查看）。
- 點擊整列或「查看」進入 `/fds/factories/:code`（用 `factory_code`，沒有則用 `id`）。列上的「上傳圖冊/報價單」只對 admin／uploader 顯示；`AppShell` 會再次查角色，再把廠家寫入 `sessionStorage` 的 `fds-upload-factory`，轉到 `/products/ai-processor`（預設文件類型圖冊）。
- 列表載入後，admin／uploader 會對狀態仍屬未開始（不在 processing／completed／review_required／failed 內）的圖冊／報價單自動呼叫 `fds_supplier_document_enqueue_parse` 排入夜間解析；失敗 toast「未能自動排入解析任務／N 份文件未能排入解析任務」。
- 文件年份顯示次序：文件自身 `document_year` → 目錄 signal 的年份 → 上載時間的上海年份。可開文件以 underline 連結「查看（年份）」呈現；沒有權限或未上傳則只顯示年份文字／「未上傳」。

### 廠家詳情（`/fds/factories/:code`）

- `FactoryDetailView` 以完整 payload 載入 edge；以 `factory_code`（不分大小寫）或 `id` 匹配，找不到 toast「找不到此廠家」並返回目錄。頂部有「重新整理」「複製連結」（複製目前 URL）、返回鍵、訂單數與意見統計。
- 五個 Tab：基本資料、訂貨記錄、客戶意見、廠家文件、Asana。URL 帶 `?asana` 時預設開 Asana tab。
- 基本資料：可編輯廠家名稱與 1–3 位大寫英文字廠家代號，儲存直接更新 Furniture `factories` 表；地址欄位只顯示「尚未錄入」文字。此頁讀的是 edge 回傳的 PMS 主檔，修改是否回寫 PMS 不在本頁程式內（現狀限制）。
- 訂貨記錄：edge 回傳的 `factory_linked_projects` 對應 `bwf_projects`，按簽署日期倒序；訂單金額欄取 `estimated_profit`。
- 客戶意見：列出 `staff_supplier_comments`（經 edge 轉成 `staff_name`／`created_at`），可輸入姓名（選填）與意見，經 `action:'save_feedback'` 寫入 PMS；空白意見會 toast 拒絕，可匿名（「匿名用戶」）。
- 廠家文件：`FactoryCatalogPanel`。有 `canView` 才載入；admin／uploader 可上傳（一次多份 PDF、可填年份、系列、產品類型、備註；證書只保存不解析），pm／designer 只可看 catalog 文件並下載；報價單檔案列只對 admin／uploader 顯示可下載。admin／uploader 可在列表把 `quote`／`catalog` 互改（`fds_supplier_document_update`），改完會影響報價的「圖冊附件」可用性。文件列表顯示年份、系列、產品類型、版本、解析狀態、上傳時間。
- Asana Tab：`AsanaFactoryLinkPanel`，可綁定 Asana task、同步 Comment 與附件；使用 edge `sync-asana-factories`、`sync-asana-documents`、`fds-asana-oauth` 與 RPC `fds_asana_factory_*`；`src/lib/asanaFactorySync.ts` 放合併／去重／回聲防護規則（留言「— 由 FDS 同步」標記、Description 以 Asana 為準但空值不覆蓋本地）。

### 舊路徑與導向

- `/products/manufacturer-catalog`、`/fds/quote/factories`、`/fds/factories/info`、`/fds/factories/upload-pdf`、`/fds/products/factories`、`/fds/products/quote-pdf` 由 `appViewFromPath()` 映射成 `fds2-products-factories`，`AppShell` 的 URL 同步會把地址改寫成 `/fds/factories`。
- `/manufacturers/:factoryCode` 是 React Router 舊分享連結，`LegacyManufacturerRedirect` 直接用 `buildFactoryDetailPath()` 轉去 `/fds/factories/:code`（留在後台殼內）。
- `canonicalizeDirectoryView()` 把 `manufacturer-catalog`、`fds2-quote-factories`、`fds2-factory-info`、`fds2-factory-upload`、`fds2-products-quote-pdf` 當成廠家目錄的等價 view。
- `/fds/factories/sales`、`/fds/factories/zones`、`/fds/factories/login`、`/fds/factories/info`、`/fds/factories/upload-pdf` 屬保留路徑，不會被當成廠家代號；`/fds/factories/sales` 是另一個「銷售表現」頁。

---

## 3. 流程

```
開啟 /fds/factories
  → loadManufacturerDirectory({action:'list'})（60 秒快取）
  → 並行查 canManageSupplierDocuments 與 listCatalogRows
  → 合併文件摘要；失敗則退回 edge 附帶的 catalog_file / quote_file
  → 前端搜尋／篩選／分頁
  → 點列或「查看」→ /fds/factories/:code → 完整 payload → 5 個 Tab
      （找不到代號：toast「找不到此廠家」，返回目錄）

廠家目錄 →「上傳圖冊/報價單」
  → 前端 / AppShell 兩次檢查 admin 或 uploader
  → 非授權：toast「只有管理員或上載員可以上傳圖冊／報價單」，不上傳
  → 授權：寫 sessionStorage fds-upload-factory → 轉 /products/ai-processor（預設 catalog）

詳情「廠家文件」→ 上傳
  → 選 PDF（每份 ≤200MB）→ 填年份／系列／產品類型
  → uploadSupplierDocument（TUS 分片上傳到 supplier-documents）→ fds_supplier_document_create
  → 非證書：fds_supplier_document_enqueue_parse → 狀態 pending／parsing，排夜間解析
  → 重複檔案：RPC 回 duplicate=true，不新建文件
  → 取消：中止未完成上傳，已保存文件保留

查看文件
  → 圖冊：任何可讀角色可開（RLS 需 doc_type=catalog 或 admin/uploader）
  → 報價單：先檢查 admin/uploader → 建立 60 秒簽名 URL 開新分頁
  → 權限不足或簽名失敗：toast 錯誤訊息
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| PMS `factories` | 廠家主檔來源；edge 以 service role 讀 `id, display_name, factory_code, contact_person, phone, location, project_number, working_folder, join_date, key_product_categories`，只取 active |
| `manufacturer_directory_signals` | Furniture RPC；回傳供應商類型、今年報價廠家、圖冊／報價單年份與 `supplier_documents` 文件連結 |
| edge `supabase-functions-fetch-manufacturer-directory` | 前端實際呼叫的 slug；另有裸 slug `fetch-manufacturer-directory` 作舊 alias。action：`list`、`count_factories`、`save_feedback`，不帶 action 回完整 payload（含 comments、factory_linked_projects、factory_stats） |
| PMS `staff_supplier_comments` | 客戶意見（factory_id、factory、comment、evaluator、created_date） |
| PMS `bwf_projects` | 詳情「訂貨記錄」來源（`project_name`、`project_content`、`signed_date`、`estimated_profit`） |
| `supplier_documents` | 原始 PDF 登記：factory_id、factory_name、doc_type（quote／catalog／price_list／certificate）、title、storage_path、file_size、content_hash、currency、source、status、error_message、document_year、series、product_categories、version_label、description、parent_document_id、part_index、page_offset、part_count、parts_done |
| `supplier_document_segments` | 解析出的頁面分段（start_page、end_page、kind、title） |
| `processing_jobs` | 解析／拆檔任務；狀態 queued／running／succeeded／failed／cancelled；`state` 斷點、attempts、max_attempts、run_after、heartbeat_at |
| Storage `supplier-documents` | 私有 bucket，200MB 上限、只限 PDF；路徑 `<廠家資料夾>/<sha256>.pdf`，有 metadata 時 `<廠家資料夾>/<doc_type>/<sha256>.pdf`；同檔重傳以內容 hash 去重 |
| `fds_supplier_document_create`／`_enqueue_parse`／`_update`／`_cancel_parts` | 前端文件寫入 RPC；create 只接受 admin／uploader（或 supplier 自己廠，見供應商專區）；update／cancel 限 admin／uploader |
| `supplier_prices` | 已審核供應商報價（其他頁使用）；本目錄不直接讀 |
| `factoryNames.ts` | 只把別名「魅格」正規化為「魅格家具 PMG」，供其他地方的下拉／篩選去重；本列表搜尋直接用 `display_name` |

---

## 5. 已知限制 / 【未實現】

- 詳情頁「基本資料」編輯寫入 Furniture 的 `factories` 表，而列表／詳情資料是由 edge 讀 PMS `factories`；修改不會在本頁重新從 PMS 反映，是否另有同步屬現有實作限制。
- 目錄完全在前端過濾，沒有伺服器分頁或全文搜尋；廠家量大時一次載入全部並在前端排序。
- edge 只允許 admin／uploader／designer／pm；`staff` 角色即使看得到側欄也會載入失敗。
- 報價單 PDF 僅 admin／uploader 可開；pm／designer 只能看年份，不能取得簽名 URL。原始 PDF 含成本，沒有「已遮蔽成本的單頁」入口。
- 舊版裸 slug 回傳的 payload 沒有 `supplier_kind` 時，前端會改用完整 payload；舊版 edge 不支援 action 時有退回路徑。
- 詳情「廠家文件」上傳模態的圖冊必填系列與至少一個產品類型；報價單與證書可只填年份。上傳時間顯示以 Asia/Shanghai 呈現。
- 列表自動排解析只作用於 admin／uploader，且只排未開始狀態的文件；已失敗文件需在文件列表手動「重新排隊解析」。
- 目前原始碼未見其他規劃中的新功能。

---

## 6. 相關 plans（可選）

- `docs/prd/FDS-2.1-技術架構.md`
- `docs/prd/FDS-V2.2.md`
