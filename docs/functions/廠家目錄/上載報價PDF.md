# 上載報價 PDF

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/products/ai-processor` |
| 一級選單 | 無側欄選單（實際入口：廠家目錄廠家詳情的「上載圖冊／報價單」，`getViewMeta` 顯示「廠家目錄／上載報價 PDF」） |
| 主要檔案 | `src/components/dashboard/AIProcessorView.tsx`、`src/components/dashboard/DocumentUploadProgress.tsx`、`src/components/dashboard/SupplierDocumentsPanel.tsx`、`src/lib/supplierDocuments.ts`、`src/lib/supplierCatalog.ts`、`src/lib/resumableDocumentUpload.ts`、`src/lib/pdfSplitCore.mjs`、`src/lib/pdfSplitLimits.ts`、`supabase/functions/process-jobs/index.ts`、`api/pdf-split.ts` |

---

## 1. 角色與權限

- 路由由 `appViewFromPath('/products/ai-processor')` 對應 legacy view `ai-processor`；`getViewMeta('ai-processor')` 回傳「廠家目錄／上載報價 PDF」。它不是 `NAV_CONFIG` 的側欄項目，`ADMIN_ONLY_VIEWS` 也沒有它，`AppShell` 沒有查角色就 render `AIProcessorView`。`supplier` 會被強制留在 `/fds/supplier`，`client` 被鎖在客戶專區。
- 真正可上載的是 `admin`／`uploader`：
  - `canManageSupplierDocuments()` 查 `bwf_has_role(['admin','uploader'])`；廠家目錄列表的「上傳圖冊/報價單」與詳情「廠家文件」上傳按鈕據此顯示，`AppShell` 的 `onOpenUpload` 亦再檢查一次，非授權 toast「只有管理員或上載員可以上傳圖冊／報價單」並拒絕。
  - RPC `fds_supplier_document_create` 只允許 `admin`／`uploader`（或 `supplier` 上載自己廠，見供應商專區）；Storage `supplier-documents` 的 insert policy 亦只允許 `admin`／`uploader`（supplier 只可寫自己廠資料夾）。
  - `supplier_documents`、`processing_jobs` 的 SELECT RLS 只允許 `admin`／`uploader`（designer／pm 只有 `doc_type='catalog'` 的有限 select）；`SupplierDocumentsPanel` 在 `canManage=false` 時只顯示「供應商原始文件只限 admin／傢俬組查看」。
- 直接以 pm／designer 開啟 `/products/ai-processor` 不會被擋，但上載時的 Storage／RPC 會拒絕；RPC 錯誤經 `rpcErrorMessage()` 轉成「沒有權限（只限 admin／傢俬組或你自己的廠家）」。
- 簽名 URL 由 `getSupplierDocumentDownloadUrl()` 取得，TTL **300 秒**（5 分鐘），指向整份原始 PDF；只有 admin／uploader 可從本頁下載。產品搜索的 `can_open_source` 亦只對 admin／uploader 為 true，edge `source-page` 同樣只允許 admin／uploader。

---

## 2. 功能說明（現狀）

- 本頁是 AI Processor 的上載／處理入口；**AI 提取審核**（`/fds/products/ai-review`）另頁負責，本文件不重複其全文。
- **第一步：選廠家**。由 edge `supabase-functions-fetch-factories` 取 `fetchFactoriesWithIds()`（失敗退回靜態 `MANUFACTURERS` 名單，顯示 `manufacturerListSource`）；可搜尋名稱或廠家代號（`factory_id`）。未選廠家前上載區 disabled，提示「請先在第一步選擇廠家，才可上傳檔案」。
- 若由廠家目錄「上傳圖冊/報價單」進入，`AppShell` 已把 `{id, code, name}` 寫入 `sessionStorage` 的 `fds-upload-factory`；本頁掛載時讀取後立即移除，填入所選廠家並把文件類型預設為「圖冊」（`catalog`），然後 return，不再恢復 IndexedDB 舊 session。
- **第二步：上傳產品檔案**。可選處理方式：
  - `PDF 背景解析`（background）：只接受 PDF（非 PDF 會 toast「背景解析只接受 PDF；Excel 或圖片請選『即時提取』後再上傳」）。逐份呼叫 `uploadWithProgress()` → `uploadSupplierDocument({source:'ai_processor', docType, currency, metadata:{document_year}, enqueue 預設 true})`。成功 toast：`splitMode==='worker'` →「已保存，等待夜間排程拆檔及解析」；有 `partCount` →「已拆成 N 段並排隊解析」；`duplicate` →「已存在，請在文件列表查看或排隊解析」；否則「已上載，解析任務已排隊」。上載期間鎖住 `documentUploadLock`，失敗 toast 顯示原因，完成後遞增 `supplierDocsRefreshKey` 重新載入文件列表。
  - `即時提取 · PDF / Excel / 圖片`（instant）：先過濾 image／PDF／xlsx／xls；PDF 大於 `PDF_EDGE_MAX_BYTES`（60MB）的會分離出來先走上述 `uploadSupplierDocument`（會排隊解析），其餘加入瀏覽器提取佇列；佇列中的 PDF 只以 `enqueue:false` 封存原檔（不排 worker，因之後在瀏覽器解析避免重複付費），圖片／Excel 不封存。之後按「產生 — 開始提取產品數據」在瀏覽器處理（屬 AI 提取流程，本文件不展開）。
- 上載區上方可選：PDF 年份（下拉 1990–2100）、PDF 文件類型（`quote` 報價單／`catalog` 圖冊；由目錄進入預設圖冊）、PDF 貨幣（HKD／RMB／USD／EUR／未標示）。上載中或已有佇列檔案時 disabled。拖放或點擊選檔，可多選。
- **檔案限制與拆檔常數**（以現行程式為準）：
  - `SUPPLIER_DOCUMENT_MAX_BYTES` = 200MB，超過直接拋「檔案超過 200MB 上限」；bucket `supplier-documents` 上限 200MB、只限 `application/pdf`。
  - `PDF_EDGE_MAX_BYTES` = 60MB；Edge worker `process-jobs` 只處理 ≤60MB 的 PDF。
  - `PDF_SPLIT_TRIGGER_BYTES` = 20MB（前端常數與 migration `20261124173000_fds26_catalog_visibility_split_and_digest.sql` 的 SQL `v_split_trigger` 都是 20971520）。**主檔大於 20MB 即由 `fds_supplier_document_enqueue_parse` 改排 `needs_split`**，不再直接跑 `parse_pdf`；`uploadSupplierDocument` 在 `oversized && enqueue` 時回傳 `splitMode:'worker'`。
  - 拆檔由 Vercel Function `api/pdf-split` 領取 `needs_split` 任務（`PDF_SPLIT_TARGET_BYTES` 10MB、`PDF_SPLIT_MAX_PAGES` 15 頁，單頁仍超 60MB 會報「無法再拆」）；拆成 `part-001-<hash>.pdf` 等分段，經 `fds_supplier_document_register_parts` 登記，再喚醒 `supabase-functions-process-jobs`。
  - `src/lib/pdfSplitCore.mjs` 的 `splitPdfUnderTarget()` 與瀏覽器拆檔常式仍存在供舊 caller／api 使用，但**現行新上載 >60MB 並不在瀏覽器拆**（程式註解即如此）；AIProcessorView 畫面提示仍寫「超過 60MB 會在瀏覽器拆成約 40MB」，屬過時文案，以實際常數為準。
- **去重**：上載前先 `crypto.subtle.digest('SHA-256')` 算檔內容 hash；路徑 `<廠家資料夾>/<hash>.pdf`（有 metadata 時 `<廠家資料夾>/<docType>/<hash>.pdf`；資料夾由 factoryId 或 factoryName 轉成 `[A-Za-z0-9_-]`、截 60 字元）。`fds_supplier_document_create` 先以 advisory lock 鎖 factory+docType+hash，再查 `supplier_documents` 同 `storage_path` 或同 factory_id+doc_type+content_hash 的根文件，存在即回 `duplicate:true`，不新建文件、不排新任務。
- **分片上載**：`uploadDocumentChunks()` 用 tus-js-client 對 Storage TUS endpoint 以 6MB chunk 續傳（hosted supabase 轉 `*.storage.supabase.co`），fingerprint 含 supabaseUrl、userId、bucket、path、file.size；Authorization 只帶目前使用者 token；對 0／409／423／429／5xx 自動重試（delay 0、1s、3s、5s、10s），支援 AbortSignal 取消；TUS 失敗後再 `storage.info(path)` 確認同大小物件存在才容許 RPC 登記，否則拋「上傳失敗：…」。上載前檢查 session，過期拋「登入已失效，請重新登入後上載」。
- **文件與解析進度面板**：`SupplierDocumentsPanel` 以 `listOnly` 嵌入（只顯示文件、狀態與操作，不顯示上載欄位），按所選廠家的 `factory_id`（相容 factoryCode 大寫）查 `supplier_documents` 根文件（`parent_document_id is null`），按建立時間倒序，取最近 50 份；有 active job 時每 5 秒靜默輪詢。
  - 文件狀態：`uploaded`（已上載）、`parsing`（解析中；最新 job queued 時顯示「排隊中」）、`review`（待審核）、`ready`（已入庫）、`failed`（失敗，顯示 error_message）。任務狀態：queued（排隊中）／running（處理中）／succeeded（完成）／failed（失敗）／cancelled（已取消）。
  - 每列顯示建立時間、廠家名（未指定廠家時）、文件類型（報價單／目錄／證書）、檔案大小、頁數（未知顯示「頁數未知」）、分段 `分段 done/total`、貨幣、來源（`source='ai_processor'` 顯示「來自 AI 處理」）、最新 job 類型與狀態（`needs_split` 顯示「拆檔」）、attempts（第 N/max 次）、job 結果摘要（segments、產品件數／需注意、成功率、建議幣種、掃描頁 OCR 統計、tokens、耗時、費用）、排隊預計處理時間（`documentQueueTiming(run_after)`：上海時間 23:00–翌日 09:00 才處理，其餘時段顯示「預計 月/日 時:分 起處理」）。
  - 操作：「下載原檔」（`getSupplierDocumentDownloadUrl` 300 秒簽名 URL 開新分頁）；任務 active 時「取消」：有分段或最新 job 為 `needs_split` → `cancelSupplierDocumentParts(doc.id)`，否則 `cancelProcessingJob(job.id)`；非證書且非 active 時顯示「排隊解析／重新排隊解析」→ `enqueueSupplierDocumentParse(doc.id)`；job 有成功結果時可「查看分段」→ `listDocumentSegments` 顯示頁碼、頁類型（封面／目錄／產品／價目表／條款／其他）、標題。
  - 進度條：有分段時以 `parts_done/part_count`；否則以 job.progress；失敗訊息優先顯示 `doc.error_message`，否則對 queued 的 job 顯示「上次失敗，將自動重試：…」。
- **夜間解析與 worker**：`fds-process-jobs` 由 pg_cron（每分鐘）或以 vault `fds_worker_secret`（`x-worker-secret` header）授權呼叫 edge `supabase-functions-process-jobs`；`parse_pdf` 只在上海時間 23:00–09:00 視窗被 claim（視窗外只 claim 其他 job 類型），每次分批處理（8 頁抽字、20 頁分類、每次一個結構 unit），用 `fds_processing_job_checkpoint` 存斷點並自我觸發下一批；heartbeat 超過 10 分鐘的 stale running 也會被 cron 喚醒；狀態只經 `fds_processing_jobs_claim` → `fds_processing_job_heartbeat` → `_complete`／`_fail` 流轉，attempts 上限預設 3。掃描頁 OCR 用 xAI Grok（edge secret `XAI_API_KEY`），頁面分類／分段與結構化用 Gemini（`GEMINI_API_KEY`）。`needs_split` 由 Vercel `api/pdf-split` 以 `x-pdf-split-secret` 或 `Authorization: Bearer <PDF_SPLIT_SECRET>` 授權領取（`PDF_SPLIT_SECRET` 需與 `CRON_SECRET` 同值供 Vercel Cron 使用）。

---

## 3. 流程

```
廠家目錄 →「上傳圖冊/報價單」（或詳情頁「廠家文件」→ 上傳）
  → admin/uploader 檢查通過 → /products/ai-processor（sessionStorage 預填廠家，預設 catalog）

/products/ai-processor
  → 選廠家（未選：上載區 disabled）
  → 選處理方式、PDF 年份／類型／貨幣
  → 選 PDF（或拖放）
      非 PDF（background）→ toast 拒絕
      >200MB → 上載函式直接拋錯
      背景解析：逐份 uploadSupplierDocument → enqueue 預設 true
      即時提取：>60MB PDF 先走 uploadSupplierDocument；其餘加入瀏覽器佇列，
                PDF 以 enqueue:false 封存原檔（不排 worker）
  → 分片上載 TUS（6MB/chunk，失敗自動重試；session 過期／中途中止 → 拋錯／取消）
  → fds_supplier_document_create
       角色／路徑／metadata 驗證失敗 → 對應中文錯誤
       重複（同路徑或同廠同類型同 hash）→ duplicate=true，不新建
       成功 → 寫 supplier_documents(status=uploaded) → enqueue 時 fds_supplier_document_enqueue_parse
  → 狀態 parsing；建立 processing_jobs(parse_pdf)（>20MB → needs_split；證書不排）
  → 文件面板每 5 秒輪詢；夜間視窗內 worker 領取
       ≤60MB：parse_pdf（extract → classify → structure 分批 checkpoint）
       >20MB：needs_split → Vercel api/pdf-split 拆檔 → fds_supplier_document_register_parts
                 → 每段 parse_pdf → 父文件狀態由 fds_supplier_document_refresh_parent 更新
  → 完成後狀態 review／ready；失敗顯示 error_message；可重新排隊或取消
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `supplier_documents` | 原始 PDF 與分段：factory_id、factory_name、doc_type（quote／catalog／price_list／certificate）、title、storage_path、file_size、content_hash、currency、source、status、error_message、document_year、series、product_categories、version_label、description、parent_document_id、part_index、page_offset、part_count、parts_done、created_at、modified_date |
| `processing_jobs` | job_type（parse_pdf、needs_split 等）、status、payload、result、document_id、progress、attempts、max_attempts、run_after、heartbeat_at、worker、pages、ocr_pages、tokens、cost_actual、error、error_log、started_at／finished_at；同一 document+job_type 只有一個 active |
| `supplier_document_segments` | 分段：document_id、seq、start_page、end_page、kind、title |
| `supplier_document_pages` | 每頁抽出的文字與頁類型等（parse_pdf 使用） |
| `supplier_document_images` | 抽出的產品圖，路徑 `product-images/supplier-extracts/<document_id>/<sha256>.jpg`；`seen_pages` 記出現過的頁碼，≥3 頁視為 logo |
| `extraction_items` | AI 結構化結果（raw_json、corrected_json、審核）；由 parse_pdf 寫入，本頁只顯示解析進度不顯示審核 UI |
| Storage `supplier-documents` | 私有 bucket、200MB 上限、只限 PDF；路徑 `<folder>/<hash>.pdf` 或 `<folder>/<doc_type>/<hash>.pdf`；檔案內容 hash 去重 |
| Storage `product-images/supplier-extracts/...` | 抽出的產品圖（由 worker 背景寫入，本頁不直接操作） |
| `fds_supplier_document_create` | 上載登記 RPC；參數含 storage_path、factory_id、factory_name、title、doc_type、currency、content_hash、source、enqueue、metadata（document_year 等）；回 documentId、jobId、duplicate、partCount／splitMode |
| `fds_supplier_document_enqueue_parse` | 排入解析：設定 parsing、建立 parse_pdf 或 needs_split、重複呼叫回 alreadyQueued；證書回 `certificate_not_parseable` |
| `fds_supplier_document_cancel_parts`／`fds_processing_job_cancel` | 取消分段或單一 job；cancel job 把仍在 parsing 的文件改回 uploaded |
| `fds_supplier_document_update` | 文件類型在 quote／catalog 間切換（本頁不直接用，詳情文件面板使用） |
| `fds_processing_jobs_claim`／`fds_processing_job_heartbeat`／`_complete`／`_fail`／`fds_processing_job_checkpoint` | worker 專用 RPC；本頁只觀察，不直接寫入 |
| `supabase-functions-process-jobs` | Edge worker 實際 slug（同時有無前綴 slug 需一起部署；cron 用前綴）；pg_cron `fds-process-jobs`、授權 header `x-worker-secret` |
| Vercel `api/pdf-split` | 領取 needs_split、下載原檔、pdf-lib 拆檔、上載分段、`fds_supplier_document_register_parts`、叫醒 process-jobs；`maxDuration=800`；memory 3009；授權 `x-pdf-split-secret`／Bearer |
| `pdfSplitLimits.ts`／`pdfSplitCore.mjs` | 60MB edge 上限、20MB 拆檔門檻、10MB 分段目標、15 頁分段上限；`partStoragePath` 命名 |
| `resumableDocumentUpload.ts` | 6MB chunk、tus 指紋與重試規則、進度 phase（preparing／uploading／retrying／splitting／registering／complete） |
| `DocumentUploadProgress.tsx` | 顯示每份檔的進度百分比、位元組、phase 中文標籤或錯誤訊息 |

---

## 5. 已知限制 / 【未實現】

- `/products/ai-processor` 沒有前端角色守衛，pm／designer 可直接開頁；但上載到 Storage／RPC 會被拒，錯誤訊息來自後端。只有 admin／uploader 可成功上載（供應商只可經 `/fds/supplier` 上載自己廠）。
- AIProcessorView 畫面文案仍寫「超過 60MB 會在瀏覽器拆成約 40MB」，與現行程式（>20MB 由 Vercel worker 拆成 ~10MB／≤15 頁）不一致；以常數與 migration 為準。
- 本頁只負責原檔上載、拆檔與解析進度；AI 提取結果的人工審核與匯入在「AI 提取審核」頁，本文件不重複。
- 解析只在上海時間 23:00–翌日 09:00 視窗執行；上載後不會即時解析。證書不排解析；`source='ai_processor'` 的 PDF 可免圖冊系列／產品類型必填。
- 文件面板只顯示 `parent_document_id is null` 的根文件；分段以各文件的「查看分段」查看，不能在面板直接管理分段。
- 文件面板列表上限 50 份、輪詢間隔 5 秒；未登入或 session 過期時上載失敗，需重新登入。
- 拆檔的 Vercel 部署前置條件（Preview 環境的 `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`PDF_SPLIT_SECRET`、Protection Bypass，正式站 rewrite 問題）屬技術架構文件範圍；若 `/api/pdf-split` 不可達，>20MB 文件會停在 needs_split／parsing。
- 目前原始碼未見其他規劃中的新功能。

---

## 6. 相關 plans（可選）

- `docs/prd/FDS-2.1-技術架構.md`
- `docs/prd/FDS-2.1-完整需求規格.md`
