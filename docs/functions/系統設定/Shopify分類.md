# Shopify 分類

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/settings/shopify-categories`、`/settings/category-management` |
| 一級選單 | 系統設定 → Shopify 分類 |
| 主要檔案 | `src/components/dashboard/CategoryManagementView.tsx`、`src/lib/categorySync.ts`、`supabase/migrations/20250137_create_bwf_product_categories.sql`、`supabase/migrations/20250145_verify_and_seed_categories.sql`、`src/components/dashboard/AppShell.tsx` |

---

## 1. 角色與權限

- **側欄可見範圍**：`NAV_CONFIG` 的 `fds2-admin-shopify` **沒有** `adminOnly` 或 `visibleTo`，即所有登入後台的內部角色（admin／uploader／pm／designer）都看得到「系統設定 → Shopify 分類」。此項**不在** `ADMIN_ONLY_VIEWS`。
- **非 admin 的預設落點**：`AppShell` 對任何 admin-only view 的守衛都會改設 `currentView='fds2-admin-shopify'`；`/settings` 前綴（沒有更具體路徑時）亦由 `appViewFromPath` 回 `category-management`。所以非 admin 開啟 admin-only 頁面（例如 `/fds/settings/users`、`/settings/system`、`/fds/settings/feedback`；客戶／供應商另依 `clientOnly`／`isSupplier` 規則）最終落在本頁。`SELF_LOADING_VIEWS` 包含 `category-management`。
- **路徑對照**：`/fds/settings/shopify-categories` ↔ view `fds2-admin-shopify`；`/settings/category-management` ↔ legacy view `category-management`；`MOVED_PAGES` 把 sitemap 指向 legacy，兩者共用同一元件。
- **後端授權**：資料表 `bwf_product_categories` 自 `supabase/migrations/20250137_create_bwf_product_categories.sql`（及重跑 seed 的 `20250145_verify_and_seed_categories.sql`）起 RLS 為 `FOR ALL USING (true) WITH CHECK (true)`，**未按角色限制**；後續 repo 未見收緊。頁面所有讀寫以登入者 JWT 直接操作該表，沒有 RPC 或角色斷言；即任何 authenticated（在 RLS 下甚至 anon）均可增刪改。介面可見性與後端授權不一致。
- **離開頁面**：`AppShell.handleViewChange` 在 `category-management` → 其他 view 時呼叫 `store.reloadProducts()`，讓分類改名後產品列表刷新。

---

## 2. 功能說明（現狀）

- **頁頭**：標題「Shopify 分類」、統計「N 個一級分類 · M 個二級分類 · K 個三級分類」、搜尋框（一級／二級／三級名稱包含比對）、「導入 Excel」、「儲存」（`dirty=false` 或儲存中停用）。資訊條寫明管理 Shopify 產品分類（支援三級），Excel 格式第一欄一級、第二欄二級、第三欄三級（可空），由第二行起，儲存後寫入 `bwf_product_categories`。
- **載入**：`select id, name, parent_id, level, sort_order from bwf_product_categories order by sort_order`。一級＝`level=1`、`parent_id` 空；二級＝`level=2` 且父在一級清單；三級＝同樣 `level=2` 但父是二級（**三級在 DB 也是 `level=2`，以 `parent_id` 區分層級**）。每次載入會自動刪除沒有二級子項的孤兒一級（舊 migration 殘留），然後重建三層樹；沒有二級的一級會補一個空白暫存二級列。載入失敗 toast「載入分類失敗」。
- **編輯**：各層名稱直接 inline 編輯（input）；一級可「新增一級分類」（暫存 id `new-l1-*`，附一個空二級）；二級有「新增二級分類」、加三級（`+`）、刪除；三級有刪除。所有變更只在畫面標記 `dirty`，要按「儲存」才寫庫；標題旁不會提示未儲存。
- **刪除**：移除的 DB 列記入 `deletedL1Ids`／`deletedL2Ids`／`deletedL3Ids`，儲存時才 delete；一級、二級 delete 會由 FK `ON DELETE CASCADE` 連帶刪子項。
- **Excel 導入**：只讀第一個工作表；略過第一行，逐列讀第 0／1／2 欄，空白時向前沿用上一個一級／二級；無有效列 toast「Excel 沒有可導入的分類」；解析失敗 toast「Excel 解析失敗」。解析後開確認 Modal，顯示一／二／三級數量並提示「導入會取代目前所有分類」；確認後把現有全部真實一級標記為刪除、畫面換成導入樹（暫存 id `imp-*`），**仍需按「儲存」才真正刪舊寫新**；取消則不改動。
- **儲存**：依序 (1) 刪除已移除的一級；(2) 刪除二級；(3) 刪除三級；(4) 逐個一級：暫存者 insert（`parent_id=null, level=1, sort_order=陣列序`），既有者 update 名稱與 `sort_order`；(5) 逐個二級：insert／update（`parent_id=一級 id, level=2`）；(6) 逐個三級：insert／update（`parent_id=二級 id, level=2`）。名稱 trimmed、空名稱列跳過。成功 toast「已儲存 Shopify 分類」並重新載入；任何一步 DB 錯誤拋出 → toast「儲存失敗」，前面已執行的刪除／新增不會回滾，畫面保留未重載的狀態。
- **與 Shopify 的關係**：本頁**沒有**呼叫任何 Shopify Admin API 或同步 edge；改的是 Supabase 的 `bwf_product_categories`（供發佈流程如 `PublishProductInfoView`、`FurnitureGroupCheckView`、`PublishedProductsView`、`PublishedProductDetailModal` 的分類標籤選用）。`src/lib/categorySync.ts` 的 `buildProductType`（「一級 / 二級」）與 `syncCategoryRenames` 只被「產品分類」頁使用，本頁未呼叫。repo 內的 edge `manage-categories`（list／create／update／delete／reorder／assign_product 等，直接用 service role）在 `src` 未見任何呼叫；Shopify 上載報告用的 `shopify_published_category_counts` RPC 與本頁無關。**後端授權待確認**（若 `manage-categories` 被外部系統呼叫）。

---

## 3. 流程

```
進入頁面（非 admin 的系統設定預設頁）
  → 讀 bwf_product_categories → 自動刪除無子項的孤兒一級 → 建三層樹
       → 失敗：toast 載入分類失敗、清單可能為空
  → 編輯名稱／新增／刪除（只改畫面、dirty=true）
  → 導入 Excel：選檔 → 解析第一工作表 → 確認 Modal
       → 無資料／解析失敗：toast 錯誤，不改畫面
       → 確認：標記全部舊一級為刪除、換成導入樹（dirty）
  → 儲存：刪 L1 → 刪 L2 → 刪 L3 → upsert L1 → upsert L2 → upsert L3
       → 全部成功：toast 已儲存、重新載入
       → 任一步失敗：toast 儲存失敗（已寫入部分保留）
  → 離開頁面：AppShell 重新載入產品清單
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `bwf_product_categories` | `id`（uuid）、`name`、`parent_id`（自參考，`ON DELETE CASCADE`）、`level`（1＝頂層，子層全存 2）、`sort_order`、時間欄；UNIQUE `(name, parent_id)`（同父不可同名）；`REPLICA IDENTITY FULL` |
| RLS | `"Allow all access to bwf_product_categories"` `FOR ALL USING (true) WITH CHECK (true)`，未限角色 |
| 三層結構 | 一級 `parent_id=null, level=1`；二級 `parent_id=一級.id, level=2`；三級 `parent_id=二級.id, level=2` |
| 讀取方 | 發佈／檢查頁的分類標籤選擇（`PublishProductInfoView`、`FurnitureGroupCheckView`、`PublishedProductsView`、`PublishedProductDetailModal`） |
| Excel 解析 | `xlsx` 庫，`sheet_to_json(header:1)`；第一工作表、首行跳過、前三欄 |
| Edge `manage-categories` | 存在但 `src` 未見呼叫；以 service role 對同一表做 CRUD；非本頁所用 |
| `src/lib/categorySync.ts` | `buildProductType`＝`L1 / L2`；`syncCategoryRenames` 寫 `products.level1_category/level2_category` 與 `ready_to_shopify.product_type`；由產品分類頁使用 |
| 其他 | 不涉及 Storage、不涉及 Shopify OAuth；無快取（每次進入重讀） |

---

## 5. 已知限制 / 【未實現】

- 沒有後端角色限制：任何登入者（RLS 下甚至匿名）都可改分類；非 admin 能看到此頁是刻意作為預設落點，但等於所有角色可改 Shopify 分類。
- 不是 Shopify 實時分類同步：只寫本地 `bwf_product_categories`；沒有呼叫 Shopify API、沒有讀取 Shopify 分類樹、沒有同步狀態或錯誤回報。
- 每次載入會自動刪除沒有二級子項的一級（含人工刻意建立者）；Excel 導入是整批取代且需再按儲存。
- 儲存非交易式：中途失敗會留下部分已刪／已寫的資料，且畫面不會自動重載。
- 沒有拖曳排序（`sort_order` 只按畫面陣列序重算）、沒有復原、沒有巢狀多於三層、沒有操作紀錄。
- `sort_order` 對多個一級 insert 時逐個往返，分類多時儲存較慢。
- 「三級」在 DB 以 `level=2` 儲存，任何直接查表只看 `level` 的程式或報表會把三級混入二級。

---

## 6. 相關 plans（可選）

- 無。
