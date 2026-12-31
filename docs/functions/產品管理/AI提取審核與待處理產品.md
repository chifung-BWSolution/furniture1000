# AI 提取審核

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/products/ai-review` |
| 一級選單 | 產品管理 → AI 提取審核 |
| 主要檔案 | `src/components/dashboard/ExtractionReviewView.tsx`、`src/lib/extractionReview.ts`、`src/lib/sourcePage.ts`、`src/components/dashboard/SourcePageDialog.tsx`、`src/lib/supplierDocuments.ts`、`src/lib/productSearch.ts`、`src/components/dashboard/navConfig.ts`、`src/components/dashboard/AppShell.tsx` |

---

## 1. 角色與權限

- 側欄：`navConfig.ts` 的「產品管理」子項沒有 `adminOnly`／`visibleTo`，所有內部角色（admin、uploader、pm、designer）都看得到選單；supplier 由 `AppShell` 轉去 `SupplierPortalView`，`quote_share`／invite 訪客（`clientOnly`）只留在客戶專區，無法進本頁。
- 進頁後元件自行呼叫 `canManageSupplierDocuments()`（RPC `bwf_has_role({ p_roles: ['admin','uploader'] })`）。非 admin／uploader 會看到鎖定卡「只限 admin／傢俬組」，文案稱「傢俬組」但程式與 RPC 實際檢查的是 `admin`、`uploader`。pm／designer 只看到鎖定卡，不能讀文件或提取結果。
- 後端授權（非只靠介面）：`fds_extraction_item_review`、`fds_extraction_items_review_batch`、`fds_import_extracted_products`、`fds_supplier_document_enqueue_parse` 都執行 `bwf_assert_role(['admin','uploader'])`；`supplier_documents`、`processing_jobs`、`extraction_items`、`supplier_document_images`、`supplier_prices`、`product_source_refs` 的 SELECT RLS 只開 admin／uploader（`supplier_documents` 另有 `doc_type='catalog'` 開放 designer／pm 的 policy，見 `20261026173000_supplier_catalog_rls_scoping.sql`，但本頁的 extraction_items 等表仍只限 admin／uploader）；前端寫入一律經 `fds_*` RPC 或 service-role worker。
- 原文 PDF：只有 admin／uploader 能取得簽名 URL。`fds_source_page_context` 與 edge `supabase-functions-source-page` 雙重檢查角色；pm／designer 目前沒有「已遮蔽成本的單頁」可看，因此完全不能開原文。
- 上載、拆檔、排程解析本身在廠家目錄的「上載報價 PDF」頁（另見 `docs/functions/廠家目錄/上載報價PDF.md`）；本頁只負責審核、匯入、重新解析失敗文件。

---

## 2. 功能說明（現狀）

- **文件清單（左欄）**：`listReviewDocuments()` 讀 `supplier_documents` 頂層文件（`parent_document_id is null`），狀態限 `review`／`ready`／`parsing`／`failed`，依 `created_at` 新到舊，最多 100 份；再用 `countExtractionItems()` 分批（每批 1000、上限 40000 列）統計每個文件的 `total`／`pending`／`attention`／`approved`／`imported`／`rejected`。沒有提取項且不是解析中／失敗的文件不列出。
- **文件搜尋與篩選**：關鍵字比對 `factory_name`／`title`；供應商下拉；階段下拉（全部／解析中／待審核／解析失敗／已審完）。文件卡顯示編號廠家名、標題、上傳時間、報價單／目錄、筆數與三個狀態數字；卡上選單可「開啟原文 PDF」或「只看未處理」。
- **空狀態**：沒有任何文件時顯示「上載報價 PDF」按鈕，`onOpenUpload` 由 `AppShell` 傳入，切到廠家目錄（`fds2-products-factories`）；篩不到文件時提示清除篩選。
- **右欄標頭**：顯示廠家、標題、供應商、上傳時間、檔案大小、頁數、文件幣種、類型（圖冊／報價單）與階段。失敗文件顯示錯誤訊息 banner 與「重新解析」按鈕（呼叫 `enqueueSupplierDocumentParse` → RPC `fds_supplier_document_enqueue_parse`，狀態設回 `parsing`、清除 `error_message`，同文件已有排隊中 `parse_pdf` job 時不重複建立）。「原文 PDF」按鈕以 `SourcePageDialog` 開啟（見下）。
- **統計卡與分頁**：文件筆數、未處理（`pending && needs_attention`）、待審核（`pending && !needs_attention`）、已匯入；兩者互斥不重複計。分頁（全部、待審核、待補充、已通過、已匯入、已拒絕）各帶數量，已匯入／已拒絕數為 0 時不顯示。「匯入產品庫」按鈕顯示可匯入數（已通過 − 已匯入），為 0 時停用。
- **列表**：欄位有選取框、圖片縮圖、型號／名稱（含系列或類別、已人手修正鉛筆標記）、尺寸（W × D × H mm 或 `dimensions_text`）、PDF 頁碼、成本價（含幣種、其他價數量）、置信度條、標籤（旗標中文、auto_imported「自動入庫」）、狀態（待審核／待補充／可匯入／已匯入／已拒絕）、操作（修正、通過、拒絕）。已匯入列鎖定勾選與操作。每頁 100 項，向下滾動或以「載入更多」續載；搜尋比對型號、名稱、系列、類別、材質；篩選頁籤沒有符合列時才自動續頁，避免白掃全文件。頁面快照存模組記憶體 10 分鐘（文件、項目、篩選、分頁、滾動位置），切頁返回不用重讀。
- **逐項審核**：列表的通過／拒絕直接呼叫 `fds_extraction_item_review(p_item_id, p_status)`；「修正提取結果」開啟 Modal，可改 `EDITABLE_FIELDS`（名稱、型號、系列、類別、闊／深／高、材質、主要顏色、成本價、幣種、售價、單位、MOQ、交貨期、有效期、描述），另有審核備註與主圖選擇。只儲存與 `raw_json` 不同的欄位到 `corrected_json`；顏色最多 3 個並經 `mapOfficialColors` 對照官方色（原文顏色另存 `original_colors`，訂造標 `custom_order`）。對話框可「保存並通過」、「只保存」、「拒絕」。
- **批次審核**：勾選未匯入列後「批量操作」提供批量通過、批量拒絕、退回待審、清除選擇，呼叫 `fds_extraction_items_review_batch`，回傳 `updated`／`blocked`；被價格閘門擋下的項目（報價單未確認價格）維持待審並以 toast 說明。批次只改狀態，不覆寫 `corrected_json`。
- **價格閘門**：`fds_extraction_price_confirmed()` 對目錄（`doc_type='catalog'`）一律放行；報價單須換算後價格為數值且 ≥0，若帶 `missing_price`／`price_not_in_source` 旗標則必須有人工 `corrected_json.price`。單項通過回 `price_needs_confirmation`，匯入跳過時 reason 為 `price_not_confirmed`。
- **匯入產品庫**：呼叫 `importExtractedProducts(doc.id)` → RPC `fds_import_extracted_products(p_document_id, p_item_ids=null)`，只處理 `status='approved'` 且未匯入的項目，依 `seq` 順序。依型號正規化鍵比對同廠家（`factory_id` 或 `factories_display_name`）的 `products.model`／`sku`：找到即沿用（不改既有產品），否則新建 `products`（`status='draft'`；`review_note='auto_imported'` 時為 `auto_imported`）；產品報價寫入 append-only 的 `supplier_prices`（`verified=true`、記幣種／單位／MOQ／有效期／頁碼／`raw_ref.price_text`、bbox；同文件同產品多項時以名稱／材質／尺寸標 `variant_label`；`other_prices` 各加一條），並 refresh 同年價格衝突；寫 `product_source_refs`（產品／文件／頁碼溯源）；更新 `extraction_items.imported_product_id`。文件尚有待審項目時維持 `review`，待審為 0 時轉 `ready`。不寫 `products.cost_price`（報價可能是外幣）。Toasts 回報新產品、沿用、報價條數，以及缺型號（`missing_model`）／價格未確認（`price_not_confirmed`）跳過數。
- **自動入庫**：worker 完成解析（非分冊）後以 service role 呼叫 `fds_auto_import_clear_extractions`：`pending` 且 `needs_attention=false`、有主圖、有型號、價格 >0、寬深高各 50–6000、且無阻擋旗標（缺價、缺圖、尺寸可疑、低置信、顏色未對上等）的項目自動改為 `approved`（`review_note='auto_imported'`）並走同一匯入 RPC。全部項目都不是 pending 時文件狀態直接 `ready`。
- **圖片**：提取圖存於 `product-images/supplier-extracted/<document_id>/<sha256>.jpg` 並登記在 `supplier_document_images`（同文件同 content hash 唯一），縮圖以 `LoadingImage` 顯示，點擊以 `ImageLightbox` 放大（`thumbWidth=160`）；編輯對話框可預覽全部 `image_ids` 並設定主圖；無 `main_image_id` 時顯示佔位圖示。同一張圖出現 ≥3 頁由 `fds_extraction_items_finalize` 標成 `logo`，並由待審項目的 `image_ids` 移除、主圖若為 logo 則重設為第一張。
- **來源頁**：`renderSourcePage()` 主要呼叫 edge `supabase-functions-source-page`（HTTP 404 才退回無前綴 `source-page`），傳 `document_id`／`page_no`／`product_id`；edge 以使用者 JWT 呼 `fds_source_page_context` 取得 `storage_path`、`page_no`、`bbox`，再以 service role 簽 5 分鐘 URL 回傳；前端用 `renderPdfPageToJpegBlob`（pdf.js）在瀏覽器畫出該頁，`SourcePageDialog` 以正規化 `bbox` 疊半透明框。「原文 PDF」與頁碼「P.n」/編輯對話框的原文連結都用同一個 Dialog。錯誤 `permission_denied`／`source_not_linked`／`document_not_found` 會 toast「無法開啟原文」並關閉對話框。
- **失敗分支**：文件清單讀取失敗顯示錯誤卡與「重試」；項目讀取失敗顯示「未能讀取提取結果」與「重試」；續載失敗 toast 並提供「重試載入」；審核、批次、匯入、重新解析失敗分別 toast 錯誤訊息。RPC 錯誤碼由 `rpcErrorMessage()` 轉中文：`permission_denied`→沒有權限（只限 admin／傢俬組）、`item_already_imported`→此項已匯入產品，不能再修改、`image_not_linked`→所選圖片不屬於此產品、`item_not_found`→找不到提取項目、`price_needs_confirmation`→報價單的價格未確認、`price_not_reviewed`→未審核的價格不能寫成正式價。匯入時文件若沒有已通過未匯入項目，按鈕停用。

---

## 3. 流程

```
上載（廠家目錄頁）→ fds_supplier_document_create 建文件與 parse_pdf job（狀態 uploaded→parsing）
  → pg_cron fds-process-jobs 喚醒 supabase-functions-process-jobs，claim → heartbeat → checkpoint → complete/fail
  → 分批 extract（抽字，掃描頁 xAI OCR）→ classify（Gemini）→ structure（Gemini responseSchema，raw_json 永不改寫）
  → fds_extraction_items_finalize（重複型號、logo 圖片、needs_attention）
  → fds_auto_import_clear_extractions（乾淨項目自動 approved + 匯入；否則留 pending）
  → 文件狀態：仍有 pending → review；沒有 pending → ready；錯誤 → failed + error_message
本頁（admin／uploader 通過 canManageSupplierDocuments）
  → 左欄挑文件 → 讀 extraction_items（每頁 100）與 supplier_document_images
  → 審核：單項通過／拒絕；或「修正提取結果」改欄位（只存差異到 corrected_json）→ 保存並通過／只保存／拒絕
       ↘ 報價單未確認價格 → RPC 回 price_needs_confirmation → toast 提示，狀態不變
  → 批量操作：批量通過／批量拒絕／退回待審（部分被價格閘門擋住 → 回報 blocked，重新載入）
  → 「匯入產品庫」：只收 approved 且未匯入；缺型號／價格未確認跳過；
       同廠家同型號沿用既有產品，只追加 supplier_prices，並寫 product_source_refs
  → 文件無 pending 時轉 ready；已匯入列鎖定
  → 原文查閱：P.n／原文 PDF → SourcePageDialog → supabase-functions-source-page（後備 source-page）
       → 角色不符 permission_denied → 「沒有權限開啟這份原文」；source_not_linked → 這份文件沒有連到此產品
  → 失敗文件「重新解析」→ fds_supplier_document_enqueue_parse（已排隊則沿用）→ parsing，等 worker 再跑
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `supplier_documents` | 供應商文件；`status`（uploaded／parsing／review／ready／failed）、`doc_type`（quote／catalog）、`factory_id`、`factory_name`、`title`、`currency`、`storage_path`、`page_count`、`file_size`、`error_message`、`parent_document_id`、`content_hash`、`document_year` |
| `extraction_items` | `raw_json`（AI 原值，永不改寫）、`corrected_json`（只存人工差異，最多備註 1000 字）、`status`（pending／approved／rejected）、`needs_attention`、`flags[]`、`confidence`、`main_image_id`、`image_ids[]`、`page_no`、`page_end`、`bbox`、`seq`、`segment_id`、`review_note`、`reviewed_by`、`reviewed_at`、`imported_product_id`、`unit_item_key`（重試冪等） |
| `supplier_document_images` | `document_id`、`page_no`、`storage_path`、`public_url`、`content_hash`、`image_type`（main／detail／dimension／fabric／logo／other）、`page_occurrences`／`seen_pages`；唯一鍵（document_id, content_hash） |
| `supplier_prices` | 正式供應商報價（append-only，`verified=true`）；`product_id`、`document_id`、`extraction_item_id`、`page_no`、`variant_label`、`currency`、`unit`、`moq`、`cost_price`、`valid_from`、`valid_to`、`raw_ref`、`quote_year`、`price_conflict` |
| `product_source_refs` | 產品↔來源文件／頁碼／bbox 溯源；唯一鍵（product_id, document_id, page_no） |
| `processing_jobs` | 佇列；`job_type='parse_pdf'`、`status`（queued／running／done／failed／cancelled）、`payload.state`（跨批斷點）、`document_id`、`error`；只經 `fds_processing_jobs_claim` → `fds_processing_job_heartbeat` → `fds_processing_job_checkpoint` → `fds_processing_job_complete`／`_fail` 流轉；另見 `fds_processing_job_cancel` |
| RPC `fds_extraction_item_review`、`fds_extraction_items_review_batch` | admin／uploader；`p_status` 限 pending／approved／rejected；已匯入項回 `item_already_imported`；主圖必須在 `image_ids` 內 |
| RPC `fds_extraction_items_finalize` | service role only；重算重複型號旗標、移除 logo 圖、`needs_attention = confidence < 0.7 或旗標含 missing_price／price_not_in_source／missing_model／currency_missing／dimension_suspicious／duplicate_model` |
| RPC `fds_import_extracted_products` | admin／uploader（worker 以 `fds.import_actor='worker'` 例外）；回 `created`／`linked`／`prices`／`skipped`／`pending` |
| RPC `fds_auto_import_clear_extractions` | service role only；自動通過並匯入乾淨項目 |
| RPC `fds_supplier_document_image_record` | service role only；一頁多圖以「文件／圖片／頁碼」唯一集合累計 `seen_pages`，冪等 |
| RPC `fds_source_page_context` | admin／uploader 才能取原文路徑；回 `storage_path`／`page_no`／`bbox` |
| Edge `supabase-functions-source-page`（後備 `source-page`） | 簽 5 分鐘私有 bucket `supplier-documents` URL；無效 JWT 401、角色不符 403 `permission_denied`、文件不存在 404 |
| Edge `supabase-functions-process-jobs`（pg_cron `fds-process-jobs`） | worker；同時有無前綴 slug，實際以排程設定為準 |
| 外部服務 | Gemini（分類、結構化、部分抽字）、xAI Grok（掃描頁 OCR，secret `XAI_API_KEY`） |

---

## 5. 已知限制 / 【未實現】

- 頁面只顯示最近 100 份頂層文件；分冊（`parent_document_id` 非空）不單獨出現，由 worker 完成後 `fds_supplier_document_merge_part` 合併。
- 匯入以 `products.model`／`sku` 正規化鍵配對同廠家，未命中即新建；`products.cost_price` 不由本頁寫入，成本只看 `supplier_prices`。`supplier_documents` 的目錄（catalog）可另供 pm／designer 看，但報價單原文與成本仍只限 admin／uploader。
- pm／designer 目前沒有任何遮蔽成本的原文單頁版本，只能由 admin／uploader 操作。後端授權待確認的項目：無（角色均由 RPC 與 RLS 明確限制）。
- 舊 lib `src/lib/extractionReview.ts` 內的 `openSourcePage` 目前未被頁面引用；本頁一律走 `SourcePageDialog`。
- `StructureConfirmDialog`／`FurnitureModel*` 不在本頁流程（用於上載頁與產品搜尋的 3D 建模）。
- 【未實現】目前原始碼未見本頁相關的新功能規劃。

---

## 6. 相關 plans（可選）

- `docs/prd/FDS-2.1-完整需求規格.md`
- `docs/prd/FDS-2.1-技術架構.md`
