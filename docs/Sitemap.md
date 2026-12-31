# Furniture 1000（FDS）全站總覽與 Sitemap

| 項目 | 內容 |
| --- | --- |
| 系統名稱 | Furniture 1000（FDS） |
| 正式域名 | `https://www.bwteam-furniture.com` |
| 權限架構 | `platform_user_profiles.role`（`admin` / `pm` / `designer` / `uploader` / `factory`）＋ `platformRole`（`staff` / `admin` / `supplier` / `client`） |
| 掃描來源 | `src/components/dashboard/navConfig.ts`、`src/lib/appSectionRoutes.ts`、`src/lib/customerPortalRoutes.ts`、`src/lib/designProjectRoutes.ts`、`src/lib/quoteRoutes.ts`、`src/App.tsx`、`src/components/dashboard/AppShell.tsx`（`renderView` 與網址同步）、`src/components/dashboard/navConfig.ts` 的 `NAV_CONFIG` / `MOVED_PAGES` |
| 說明書載入器 | `src/lib/prd-docs.ts`：`docs/Sitemap.md?raw` 置頂、`import.meta.glob('/docs/functions/**/*.md', { query: '?raw', import: 'default', eager: true })`、`import.meta.glob('/docs/prd/**/*.md', …)`；`src/components/dashboard/admin/PrdDescriptionsView.tsx` 顯示；`stripUnimplementedLines()` 逐行過濾含「【未實現】」的行 |
| 頁面文件 | `docs/functions/<模組>/<頁面>.md`（一頁一檔，共 71 份） |
| 掃描日期 | 2026-12-31 |

說明：

- 路由以實際 canonical 路徑為主，別名／舊連結列在各頁文件檔頭與本文「舊版／相容入口」。
- 客戶專區 canonical 為 `/customer/...`；側欄的 `/fds/customer/...` 是相容入口，進入後 `AppShell` 會校正為 `/customer/...`，切換頁面時保留 `?quote_share=` 與 `?portal_token=`。
- 「一級選單」依 `NAV_CONFIG` 的次序分組；未掛側欄的獨立頁與子流程另列於文末。
- 所有頁面均為現狀說明；規劃中但未上線的內容在文件中以「【未實現】」逐行標示，不會顯示於產品說明書頁面。

---

## 主頁

### 主頁總覽

- 路由：`/`
- 文件：[主頁總覽](functions/主頁/主頁總覽.md)

## 設計師選傢俬

### 產品類型

- 路由：`/fds/designer/types`（詳情：`/fds/designer/types/:productId`）
- 文件：[產品類型與搜尋](functions/設計師選傢俬/產品類型與搜尋.md)

### 產品PDF

- 路由：`/fds/designer/pdf`
- 文件：[產品PDF](functions/設計師選傢俬/產品PDF.md)

### 常用傢俬

- 路由：`/fds/designer/common`
- 文件：[常用傢俬與圖冊](functions/設計師選傢俬/常用傢俬與圖冊.md)

### 最新產品

- 路由：`/fds/designer/latest`
- 文件：[最新產品](functions/設計師選傢俬/最新產品.md)

## PM報價

### 報價預算

- 路由：`/fds/pm/budget`（內頁表單：`/fds/pm/quick`）
- 文件：[報價預算與簡報生成](functions/PM報價/報價預算與簡報生成.md)

### 快速報價

- 路由：`/fds/pm/package`
- 文件：[快速報價](functions/PM報價/快速報價.md)

### 簡報生成

- 路由：`/fds/pm/presentation`
- 文件：[簡報生成](functions/PM報價/簡報生成.md)

## 成功案例

### 項目列表

- 路由：`/fds/cases/orders`
- 文件：[項目列表與完工相片](functions/成功案例/項目列表與完工相片.md)

### 完工相片

- 路由：`/fds/cases/photos`
- 文件：[完工相片](functions/成功案例/完工相片.md)

### 知名客戶

- 路由：`/fds/cases/clients`
- 文件：[知名客戶](functions/成功案例/知名客戶.md)

## 傢俬報價

### 報價一覽

- 路由：`/fds/quote/list`（別名 `/quote`）
- 文件：[報價一覽與快速報價](functions/傢俬報價/報價一覽與快速報價.md)

### 快速報價

- 路由：`/fds/quote/quick`（別名 `/quote/quick`；編輯子頁 `/quote/<quote_id>`、`/quote/<quote_id>V<版本號>`）
- 文件：[快速報價](functions/傢俬報價/快速報價.md)
- Tab：平面圖「查看模式／編輯模式」、識別類型「平面識別／傢俬識別」（報價編輯器的平面圖工具）

### 報價參考分析

- 路由：`/fds/quote/reference`
- 文件：[報價參考分析與電郵跟進](functions/傢俬報價/報價參考分析與電郵跟進.md)

### 常用傢俬

- 路由：`/fds/quote/common`
- 文件：[常用傢俬與圖冊](functions/設計師選傢俬/常用傢俬與圖冊.md)（與設計師選傢俬共用同一頁）

### 大金額投標

- 路由：`/fds/quote/large`（別名 `/quote/large-amount`）
- 文件：[大金額投標](functions/傢俬報價/大金額投標.md)

### 報價回收桶

- 路由：`/fds/quote/trash`
- 文件：[報價回收桶](functions/傢俬報價/報價回收桶.md)

### 報價單格式設定

- 路由：`/fds/quote/format`
- 文件：[報價單格式設定](functions/傢俬報價/報價單格式設定.md)

### 電郵設定

- 路由：`/fds/quote/email-settings`
- 文件：[電郵設定](functions/傢俬報價/電郵設定.md)

### 圖片庫

- 路由：`/fds/quote/photos`
- 文件：[圖片庫](functions/傢俬報價/圖片庫.md)

## 廠家目錄

### 邀請廠家

- 路由：`/fds/factories/login`
- 文件：[邀請廠家](functions/廠家目錄/邀請廠家.md)

### 廠家目錄

- 路由：`/fds/factories`（詳情 `/fds/factories/:code`）
- 文件：[廠家目錄與RFQ採購](functions/廠家目錄/廠家目錄與RFQ採購.md)
- Tab：基本資料／訂貨記錄／客戶意見／廠家文件／Asana

### 銷售表現

- 路由：`/fds/factories/sales`
- 文件：[廠家報告](functions/分析報表/廠家報告.md)（與分析報表 → 廠家報告同一頁）

### RFQ 採購

- 路由：`/fds/procurement/rfqs`（新增 `/fds/procurement/rfqs/new`、詳情 `/fds/procurement/rfqs/:id`）
- 文件：[RFQ採購](functions/廠家目錄/RFQ採購.md)

## 產品管理

### AI 提取審核

- 路由：`/fds/products/ai-review`
- 文件：[AI提取審核與待處理產品](functions/產品管理/AI提取審核與待處理產品.md)

### 待處理產品

- 路由：`/fds/products/pending`
- 文件：[待處理產品](functions/產品管理/待處理產品.md)
- Tab：本地 AI 草稿／已同步 Shopify／全部

### 圖冊

- 路由：`/fds/products/catalog`
- 文件：[圖冊](functions/產品管理/圖冊.md)

### 產品報告

- 路由：`/fds/products/report`
- 文件：[產品報告](functions/產品管理/產品報告.md)

## 網上發布

### 產品文案

- 路由：`/fds/publish/copywriting`
- 文件：[Shopify上架流程](functions/網上發布/Shopify上架流程.md)

### 產品價錢

- 路由：`/fds/publish/price`
- 文件：[產品價錢](functions/網上發布/產品價錢.md)

### 傢俬組檢查

- 路由：`/fds/publish/check`
- 文件：[傢俬組檢查](functions/網上發布/傢俬組檢查.md)

### 準備上載

- 路由：`/fds/publish/ready`
- 文件：[準備上載](functions/網上發布/準備上載.md)

### 已上載產品

- 路由：`/fds/publish/published`
- 文件：[已上載產品](functions/網上發布/已上載產品.md)

### 異常價錢產品

- 路由：`/fds/publish/abnormal-price`
- 文件：[異常價錢產品](functions/網上發布/異常價錢產品.md)

### 整合相似

- 路由：`/fds/publish/similar`
- 文件：[整合相似](functions/網上發布/整合相似.md)

## 分析報表

### 報價表現

- 路由：`/fds/reports/quote-performance`
- 文件：[報價表現與銷售報表](functions/分析報表/報價表現與銷售報表.md)

### 廠家報告

- 路由：`/fds/reports/factory`（同 `/fds/factories/sales`）
- 文件：[廠家報告](functions/分析報表/廠家報告.md)

### 報價單產品報告

- 路由：`/fds/reports/product`
- 文件：[產品報告](functions/產品管理/產品報告.md)（與產品管理 → 產品報告同一頁）

### 運輸及安裝成本

- 路由：`/fds/reports/quote-cost`
- 文件：[運輸及安裝成本](functions/分析報表/運輸及安裝成本.md)

### Shopify 上載產品紀錄

- 路由：`/fds/reports/upload-log`
- 文件：[Shopify上載產品紀錄](functions/分析報表/Shopify上載產品紀錄.md)

## 系統設定

### 用戶管理

- 路由：`/fds/settings/users`
- 文件：[用戶管理](functions/系統設定/用戶管理.md)

### 登入紀錄

- 路由：`/fds/settings/login-history`
- 文件：[登入紀錄](functions/系統設定/登入紀錄.md)

### Shopify 分類

- 路由：`/fds/settings/shopify-categories`
- 文件：[Shopify分類](functions/系統設定/Shopify分類.md)

### 產品分類

- 路由：`/fds/settings/product-categories`
- 文件：[產品分類](functions/系統設定/產品分類.md)

### 系統設定

- 路由：`/fds/settings/system`
- 文件：[系統設定](functions/系統設定/系統設定.md)

### 產品說明書

- 路由：`/fds/settings/prd`
- 文件：[管理員運維套件](functions/系統設定/管理員運維套件.md)

### 更新記錄

- 路由：`/fds/settings/changelog`
- 文件：[更新記錄](functions/系統設定/更新記錄.md)

### 定時自動流程

- 路由：`/fds/settings/auto-flows`
- 文件：[定時自動流程](functions/系統設定/定時自動流程.md)

### API + MCP 連接

- 路由：`/fds/settings/api-mcp-connections`
- 文件：[API與MCP連接](functions/系統設定/API與MCP連接.md)

### 每日指令記錄

- 路由：`/fds/settings/daily-command-logs`
- 文件：[每日指令記錄](functions/系統設定/每日指令記錄.md)
- Tab：指令明細／每日統計／程式員表現

### AI用量統計

- 路由：`/fds/settings/usage`
- 文件：[AI用量統計](functions/系統設定/AI用量統計.md)

### 開發成本

- 路由：`/fds/settings/development-cost`
- 文件：[開發成本](functions/系統設定/開發成本.md)

### 電郵通知

- 路由：`/fds/settings/email`
- 文件：[電郵與通知設定](functions/系統設定/電郵與通知設定.md)

### SKP Worker

- 路由：`/fds/settings/skp-workers`（授權頁 `/fds/settings/skp-workers/authorize`）
- 文件：[SKP Worker](functions/系統設定/SKP-Worker.md)

### 意見反饋

- 路由：`/fds/settings/feedback`
- 文件：[意見反饋](functions/系統設定/意見反饋.md)

## 客戶專區

### 報價方案

- 路由：`/customer`（別名 `/customer/quote-schemes`、`/fds/customer/quote-schemes`）
- 文件：[客戶報價分享與互動](functions/客戶專區/客戶報價分享與互動.md)
- Tab：報價明細／探索家具／變更記錄／條款及付款

### 產品搜尋

- 路由：`/customer/product-search`
- 文件：[產品搜尋](functions/客戶專區/產品搜尋.md)

### 傢俬訂製

- 路由：`/customer/custom-furniture`
- 文件：[傢俬訂製](functions/客戶專區/傢俬訂製.md)

### 付款+送貨

- 路由：`/customer/payment-delivery`
- 文件：[付款與送貨](functions/客戶專區/付款與送貨.md)

### 訂單狀況

- 路由：`/customer/order-status`
- 文件：[訂單狀況](functions/客戶專區/訂單狀況.md)

### 成功案例

- 路由：`/customer/case-studies`
- 文件：[成功案例](functions/客戶專區/成功案例.md)

### 服務一覽

- 路由：`/customer/services`
- 文件：[服務一覽](functions/客戶專區/服務一覽.md)

### 公司資料

- 路由：`/customer/company-info`
- 文件：[公司資料](functions/客戶專區/公司資料.md)

### 聯絡我們

- 路由：`/customer/contact`
- 文件：[聯絡我們](functions/客戶專區/聯絡我們.md)

### 機構採購帳號

- 路由：`/customer/org-account`
- 文件：[機構採購帳號](functions/客戶專區/機構採購帳號.md)

---

## 未掛側欄的獨立頁（依路由與業務功能分組）

### 設計方案工作區（傢俬報價）

- 平面圖與房間 `/project/project-list`（別名 `/project`）：[平面圖與房間](functions/傢俬報價/平面圖與房間.md)
- 設計專案（配置傢俬）`/project/design-projects`（詳情 `/project/design-projects/:projectId`；舊 `/design-projects`、`/design-projects/:projectId`）：[設計專案](functions/傢俬報價/設計專案.md)
- 邀請客戶 `/project/invite-clients`：[邀請客戶](functions/傢俬報價/邀請客戶.md)

### PM 報價內頁

- 報價預算表單 `/fds/pm/quick`（側欄隱藏）：見 [報價預算與簡報生成](functions/PM報價/報價預算與簡報生成.md)
- 專業說明 PDF `/fds/pm/pro-pdf`（側欄隱藏，由簡報生成／Canva handoff 進入）：[專業說明PDF](functions/PM報價/專業說明PDF.md)

### 分享與邀請

- 套餐報價分享 `/package-quote/:token`（免登入分享連結）：[套餐報價分享](functions/傢俬報價/套餐報價分享.md)
- RFQ 邀請頁 `/rfq/invite/:token`（廠家邀請連結）：[RFQ邀請頁](functions/廠家目錄/RFQ邀請頁.md)
- 報價短連結 `/q/:code`（導向 `/customer?quote_share=...`）：見 [客戶報價分享與互動](functions/客戶專區/客戶報價分享與互動.md)

### 廠家與供應商

- 廠家分區 `/fds/factories/zones`（側欄隱藏）：[廠家分區](functions/廠家目錄/廠家分區.md)
- 上載報價 PDF `/products/ai-processor`（廠家目錄 → 上載入口）：[上載報價PDF](functions/廠家目錄/上載報價PDF.md)
- 供應商專區 `/fds/supplier`（分區 `/fds/supplier/products`、`/fds/supplier/catalogs`、`/fds/supplier/compliance`、`/fds/supplier/company`、`/fds/supplier/logins`、`/fds/supplier/about`；只限 `supplier` 平台角色）：[供應商專區](functions/廠家目錄/供應商專區.md)

### 認證回調（非獨立選單頁，歸入所屬流程文件）

- `/auth/pms/callback`：PMS SSO 回調，見 [主頁總覽](functions/主頁/主頁總覽.md)
- `/auth/shopify/callback`：Shopify OAuth 回調，見 [Shopify上架流程](functions/網上發布/Shopify上架流程.md)
- `/auth/supplier-link`：廠家登入連結交換，見 [邀請廠家](functions/廠家目錄/邀請廠家.md) 與 [供應商專區](functions/廠家目錄/供應商專區.md)
- `/fds/asana/callback`：Asana OAuth 回調，完成後回到 `/fds/factories/:code?asana=connected|error`，見 [廠家目錄與RFQ採購](functions/廠家目錄/廠家目錄與RFQ採購.md)

## 舊版／相容入口

| 舊入口 | 實際到達頁面 |
| --- | --- |
| `/fds/designer/su`、`/fds/designer/3d` | 產品類型（`/fds/designer/types`） |
| `/design-projects`、`/design-projects/:projectId` | 設計專案（`/project/design-projects…`） |
| `/products/manufacturer-catalog`、`/manufacturers/:factoryCode` | 廠家目錄（`/fds/factories`、`/fds/factories/:code`） |
| `/fds/quote/factories`、`/fds/factories/info`、`/fds/factories/upload-pdf`、`/fds/products/factories`、`/fds/products/quote-pdf` | 廠家目錄（`/fds/factories`） |
| `/quote` | 報價一覽（`/fds/quote/list`） |
| `/quote/quick`、`/quote/<quote_id>`、`/quote/<quote_id>V<版本號>` | 快速報價／報價編輯（`/fds/quote/quick`、`/quote/quick`） |
| `/quote/large-amount` | 大金額投標（`/fds/quote/large`） |
| `/fds/products/pending` 舊側欄 view `listed-products` 路徑 `/products/listed-products` | 待處理產品（`/fds/products/pending`） |
| `/products/product-catalog` | 圖冊（`/fds/products/catalog`） |
| `/fds/quote/report`、`/reports/product` | 產品報告（`/fds/products/report`、`/fds/reports/product`） |
| `/reports/sales` | 廠家報告（`/fds/reports/factory`） |
| `/settings/upload-product-log`、`/reports/upload-product-log` | Shopify 上載產品紀錄（`/fds/reports/upload-log`） |
| `/settings/user-management`、`/settings/login-history`、`/settings/category-management`、`/settings/category-registry`、`/settings/system` | 對應的系統設定頁 |
| `/publish/copywriting`、`/publish/product-info`、`/publish/furniture-group-check`、`/publish/ready-to-publish`、`/publish/published-products`、`/publish/abnormal-price-products` | 對應的網上發布頁（`/fds/publish/...`） |
| `/fds/customer/...` | 對應客戶專區頁（`/customer/...`），保留 `portal_token`／`quote_share` query |

## 失效入口與待確認

- `AppShell` 保留 `publish-precheck`（`PublishPrecheckView`）的 render 分支，但 `appSectionRoutes.ts` 的 `VIEW_PATHS` 沒有對應路徑，`NAV_CONFIG` 亦沒有掛上；目前沒有可見的網址入口，屬程式碼殘留而非可用選單頁。
- `PlannedPage`（「此頁面待開發」）與 `PlaceholderView`（「即將推出」）目前沒有被任何 `fds2-*` 側欄項目觸發：現有側欄頁面均已接到實際元件。若日後新增未接上的 `fds2-*`，會自動落入 `PlannedPage`。
- 以下屬環境或後端設定，靜態原始碼無法確認正式環境結果，需在部署環境核對（各頁文件內亦已標示）：
  - PMS 權限模組 `check_permission` 對各帳號的實際結果，以及 PMS 正式庫／分支 QMS_dev 的欄位差異。
  - Supabase 正式庫（`riaubhtruisbwdlwjzur`）與 FDS 2.0 分支（`omxizeukbcqzsnjsuwod`）實際已套用的 migration、RLS policy 與 GRANT，以及 Storage bucket policy。
  - 個別 Edge Function 是否已以正確 slug 部署（`supabase-functions-<name>` 對照前端 `functions.invoke`）。
  - 排程（pg_cron / Vercel Cron）在正式環境的實際啟用狀態；頁面內的開關只代表讀到的設定值。
