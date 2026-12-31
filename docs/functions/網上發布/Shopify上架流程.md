# Shopify 上架流程

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/publish/copywriting`、`/publish/copywriting` |
| 一級選單 | 網上發布 → 產品文案 |
| 主要檔案 | `src/components/dashboard/publish/PublishCopywritingView.tsx`、`src/components/dashboard/publish/usePublishRtsList.tsx`、`src/lib/rtsProductSync.ts`、`src/lib/imageStorage.ts`、`src/lib/publishPipeline.ts`、`src/components/auth/ShopifyCallback.tsx`、`src/hooks/use-app-store.ts` |

---

## 1. 角色與權限

- 路由映射：`src/lib/appSectionRoutes.ts` 將 `/fds/publish/copywriting` 映射到 `fds2-publish-copy`；`src/components/dashboard/navConfig.ts` 的 `MOVED_PAGES`／`implementedPage()` 把它對應到 legacy view `publish-copywriting`，`AppShell` 以 `contentView` 渲染。`/publish/copywriting` 直接是 `publish-copywriting`（`/publish` 前綴未識別 slug 亦回此頁）。
- `NAV_CONFIG`「網上發布」七個子項（`fds2-publish-*`）均無 `adminOnly`、`visibleTo`、`hidden`，`ADMIN_ONLY_VIEWS` 也不含它們 → 所有 staff／admin 帳號可見可進。
- `client` 角色與 `quote_share` 訪客被 `clientOnly` 鎖在客戶專區；`supplier` 只渲染 `SupplierPortalView` 並導向 `/fds/supplier` → 兩者都不能進入本頁。
- 本頁無頁內角色分流：任何能進入且已登入的使用者都可編輯、AI 生成、提交、勾選「暫不考慮／還原」。
- 後端：`ready_to_shopify`、`products`、`upload_log` 的 RLS 為 authenticated 全開（`supabase/migrations/20250162_create_ready_to_shopify.sql`、`20250710_add_checked_edited_at_and_upload_log.sql`）；列表 RPC `get_publish_rts_rows`／`get_publish_rts_count`／`get_publish_rts_factories` 授權 `anon, authenticated`，以 SQL 條件過濾而非角色。未見 publish 專屬角色限制，正式庫 policy 是否另行收緊（待確認）。

## 2. 功能說明（現狀）

- 列表來源：`get_publish_rts_rows`，`p_stage='copywriting'`；條件 `products.shopify_product_id is null`、`ready_to_shopify.in_shopify_queue=true`、`copy_done` 為 false／null、`rejected` 與目前檢視相符。`usePublishRtsList` 以 `copy_queued_at desc`、`imported_at desc` 排序，伺服器分頁 20／50／100（預設 20），可搜尋（名稱／SKU／型號／廠家 ID）、篩一級／二級分類（`product_category`）、多選廠家；同資料夾的 `usePublishList.tsx` 目前未被引用。
- 列表只取輕量欄位（`description_preview` 320 字、HTTP 縮圖），重欄位不進列表，符合 CLAUDE.md「列表不得 select 全部欄位」。
- 兩個檢視：**產品文案**（待處理）與 **不考慮產品**。勾選後按「暫不考慮」→ `ready_to_shopify.rejected=true`；在「不考慮產品」勾選後按「還原」→ `rejected=false`、`copy_queued_at=now`，並以 `syncRtsWorkflowToProduct` 同步 `products.copy_queued_at`；兩者均為欄位更新、不刪資料。
- 開啟編輯（`openProduct`）：先以目前列資料填入，再個別懶載入 `products` 的 `image_url,images,image_url_2,image_url_3,lifestyle_image_url`（由 `collectProductGalleryUrls` 組圖庫）與 `ready_to_shopify` 的 `title,body_html,image_url,images,shopify_page_title,shopify_page_description,shopify_url,handle,sku`；RTS 已存值優先覆蓋，`body_html` 只在比 `products.description` 長時採用（避免舊短稿蓋新內容）。
- 編輯欄位：Shopify 產品名稱、產品編碼（SKU）、Shopify 產品說明（富文本編輯器，支援粗體／斜體／顏色／列表／對齊／插入圖片）、主圖與其他圖片（拖拉互換／排序、刪除、上傳，上限 5MB）、搜尋引擎「頁面標題」（上限 70 字）、「Meta 描述」（上限 160 字）、網址控制代碼 `handle`（預覽 `/products/<handle>`）。售價／分類／標籤在此頁只讀顯示，**沒有價錢或匯率欄位**；共用編輯彈窗 `ProductDetailModal` 不由此頁開啟。
- AI：兩顆「AI 生成」按鈕直接 `fetch` 呼叫 `supabase-functions-gemini-proxy`（`feature: publish_copywriting`）。文案按鈕把目前說明改寫成約 300 字港式繁體 5 段格式（依分類推導使用情景）；Meta 按鈕須先有說明文字，輸出截斷至 160 字元。**沒有翻譯功能**（AI 只生成文案與 Meta 描述）。
- 圖片：上傳前檢查為圖片檔、≤5MB；主圖存 `image_url`、其他圖存 `images`（`[{src,position}]`）；富文本內貼圖亦上傳 Storage。寫入前由 `uploadImageSourceToStorage`／`uploadFileToStorage` 上傳至 `product-images` bucket 並轉 HTTP URL（`src/lib/imageStorage.ts`），不以 base64 寫 DB。顯示用 `LoadingImage` 縮圖、`ImageLightbox` 放大。
- 「儲存」：上傳圖片 → `ready_to_shopify.upsert(onConflict product_id)` 寫 `title,sku,body_html,image_url,images,vendor,product_type,handle,status='draft',tags,price=salePrice??price,shopify_page_title,shopify_page_description,shopify_url,imported_at,in_shopify_queue=true`；再 `syncRtsContentToProduct`（products 的 title／description／description_html／sku）與 `syncRtsGalleryToProduct`（主圖／`image_url_2/3`／`images`）。**不設 `copy_done`**，產品留在文案頁。
- 「提交到下一步」：同上儲存並寫 `copy_done=true`、`copy_done_at`（HK 時間）、`revert_reason=null`；`syncRtsWorkflowToProduct` 寫 `products.copy_done=true, copy_done_at, revert_reason=null`；寫 `upload_log`（stage `copywriting`、action `submit`）；成功清空 `activeId`、重載列表並提示已移至「產品價錢」。失敗保留畫面與輸入。
- 退回非破壞性：退回本頁產品由「產品價錢」、「傢俬組檢查」、「準備上載」觸發。`products.copy_done/info_done/ready_to_publish` 設 false、**保留 `in_shopify_queue=true`**、`ready_to_shopify.furniture_group_checked=null`、`revert_reason` 寫入並於本頁卡片顯示琥珀色退回原因標籤；`body_html`／`images`／SEO／`sku`／`price` 全部保留，不 DELETE。只有發佈成功後 `removeProductFromPublishPipeline` 才刪 RTS 並清 `in_shopify_queue`／`ready_to_publish`。
- 發佈 Shopify（由準備上載頁觸發）：TopBar「上傳到 Shopify」→ `PublishModal` 確認 → `store.publishSelected`：解析所選 RTS、跳過已有 `shopify_product_id`、缺尺寸者跳過並留在原頁、`products.status='publishing'`、同步合併圖庫、逐件 invoke `supabase-functions-publish-to-shopify`（`{products:[item], force_create:true}`）。成功（`result.success` 且 action 非 `created_without_image`）→ `products.status='success'`、寫 `shopify_product_id/synced_at`、`ready_to_publish=false`、清舊 mirror、`removeProductFromPublishPipeline`、寫 `upload_log`（stage `ready_to_publish`、action `upload`）；失敗 → `products.status='error'` 及 `error_message`，RTS 保留在準備上載；Toast 顯示成功／部分成功／失敗。`store.retryPublish` 提供單件重試（同 slug、不帶 `force_create`）。
- Shopify callback 子流程：`/auth/shopify/callback`（`src/App.tsx`）渲染 `ShopifyCallback`。Case 1：query 已帶 `access_token`＋`shop`（edge 已交換）→ 存 `localStorage.app-settings`（`shopifyApiKey/shopifyStoreUrl/isConnected`）並以 modal 顯示 token 供複製至 Edge Secrets；Case 2：帶 `code`＋`shop` → invoke `supabase-functions-shopify-oauth-callback`（連同指向 `kqwktnplkqucsbasyfjl` 專案 callback 的 `redirect_uri`）交換並存本地設定；缺 `code`／`shop` 顯示 Missing OAuth parameters；Exchange 失敗顯示錯誤與返回 Dashboard。此頁不在後台殼內；正式使用以 `SettingsView` 的 Shopify 連接設定為入口。
- Token 自動刷新：pg_cron job `shopify-token-hourly-refresh`（`supabase/migrations/20250168_fix_shopify_token_cron.sql`）每小時呼叫 `supabase-functions-refresh-shopify-token`；函式讀 `shopify_connections`，優先 `refresh_token` grant、無 refresh_token 時用 `client_credentials`，更新 `access_token`／過期時間並可同步 Edge Secret。

## 3. 流程

```
A. 產品文案（本頁）
待處理產品「A 加入 Shopify」→ ready_to_shopify 建立列（in_shopify_queue=true、copy_done=false）
  → 產品文案列表（get_publish_rts_rows）
  → 開啟編輯 → 懶載入 products/RTS 重欄位
  → 改名稱/SKU/說明/圖片/SEO/handle（AI 生成文案、Meta）
  → 儲存（RTS upsert + 同步 products，不推進）
  → 提交到下一步（copy_done=true, copy_done_at, 清 revert_reason, 寫 upload_log）
      → 失敗：toast 錯誤，留在本頁
  → 產品價錢頁（info_done=false, copy_done=true）
  → 完成（info_done=true, furniture_group_checked=false）→ 傢俬組檢查
  → 加入到準備上載（furniture_group_checked=true, products.ready_to_publish=true）→ 準備上載
  → TopBar「上傳到 Shopify」→ PublishModal
  → store.publishSelected（尺寸檢查 → 逐件 invoke supabase-functions-publish-to-shopify, force_create:true）
      → 成功：products status=success + shopify_product_id，removeProductFromPublishPipeline（刪 RTS、in_shopify_queue=false、ready_to_publish=false），upload_log
      → 失敗：products status=error + error_message，RTS 保留，留在準備上載
  → 已上載產品（shopify_products mirror）

B. 退回（由之後階段發起，非破壞性）
退回 → products copy_done/info_done/ready_to_publish=false，in_shopify_queue 保留 true
      → ready_to_shopify furniture_group_checked=null，revert_reason 寫入
      → 回到產品文案列表（顯示退回原因標籤），RTS 資料保留不 DELETE

C. Shopify OAuth callback
Settings 連接 Shopify → Shopify 授權 → /auth/shopify/callback
  → 帶 access_token：直接存本地並顯示 token modal
  → 帶 code+shop：invoke supabase-functions-shopify-oauth-callback 交換 → 成功存本地；失敗顯示錯誤
  → 每小時 cron shopify-token-hourly-refresh → supabase-functions-refresh-shopify-token 更新 access_token
```

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `ready_to_shopify` | 文案到上載的工作列：`title,body_html,sku,image_url,images,vendor,product_type,handle,shopify_page_title,shopify_page_description,shopify_url,tags,price,status,copy_done,copy_done_at,copy_queued_at,info_done,info_completed_at,furniture_group_checked,ready_to_publish_at,checked_edited_at,rejected,revert_reason,configurable,imported_at,in_shopify_queue,cost,dimensions,in_stock,customize,my_fields.materials` |
| `products` | 目錄主檔：流程旗標 `in_shopify_queue,copy_done,copy_done_at,copy_queued_at,info_done,ready_to_publish,revert_reason`；內容 `title,description,description_html,sku,image_url,images,image_url_2,image_url_3,sale_price,cost_price,shopify_product_id,status,error_message,synced_at` |
| `upload_log` | 操作紀錄：`product_id,rts_id,stage,action,page_label,product_sku,user_id,user_email,user_name,logged_at`；文案提交寫 `copywriting/submit` |
| `shopify_connections` | Shopify OAuth 連線：`access_token,refresh_token,token_expires_at,refresh_token_expires_at,client_id,client_secret,shop_domain` |
| `get_publish_rts_rows`／`_count`／`_factories` | 列表 RPC（`p_stage='copywriting'`），以 `shopify_product_id is null`、`in_shopify_queue`、`copy_done`、`rejected` 過濾，不載入重欄位 |
| `supabase-functions-gemini-proxy` | AI 文案／Meta 描述生成（POST，body 含 `model,feature,contents`） |
| `supabase-functions-publish-to-shopify` | 建立 Shopify 商品（force_create）、上傳圖片、寫回 `shopify_products`；回傳 `results[].{success,shopify_product_id,action,error}` |
| `supabase-functions-sync-from-shopify` | 從 Shopify 同步產品至 `products`（見「已上載產品」）；`preview_only` 為預覽 |
| `supabase-functions-refresh-shopify-token` | 每小時 token refresh（cron `shopify-token-hourly-refresh`） |
| `supabase-functions-shopify-oauth-callback` | OAuth code 換 access token |
| `product-images` Storage bucket | 產品圖片／縮圖儲存；由 `imageStorage.ts` 上傳並回寫 HTTP URL |

## 5. 已知限制 / 【未實現】

- 文案頁沒有翻譯功能，也沒有價錢／匯率欄位（售價取 `ready_to_shopify.price` 或 `products.sale_price`，不可在此編輯）。
- AI 生成依賴外部 Gemini 代理；代理失敗或無回傳內容時只顯示 toast，不改動欄位。
- 「提交到下一步」沒有必填驗證（名稱、說明可空白即提交）。
- 圖片上傳失敗會回退原字串並提示；主圖未成功上傳 Storage 時會中止儲存並要求重選。
- 退回的 `revert_reason` 由發起頁寫入；傢俬組檢查頁的「退回產品文案」目前不帶原因。
- 列表 RPC 授權為 `anon, authenticated`，RLS 對 authenticated 全開；正式庫是否有額外角色 policy 需再確認（待確認）。
- 路由同時存在 `/fds/publish/*`（側欄 sitemap view）與 `/publish/*`（legacy view）；`/fds/publish/*` 依賴 `MOVED_PAGES` 的 `implementedPage` 對應。
- 目前原始碼未見相關規劃的新功能。

## 6. 相關 plans

- 無。
