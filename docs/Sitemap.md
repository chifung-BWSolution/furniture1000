# Furniture 1000（FDS）全站總覽與 Sitemap

| 項目 | 內容 |
| --- | --- |
| 系統名稱 | Furniture 1000（FDS） |
| 正式域名 | `https://www.bwteam-furniture.com` |
| 權限架構 | `platform_user_profiles.role`（`admin` / `pm` / `designer` / `uploader` / `factory`） |
| 主路由檔 | `src/lib/appSectionRoutes.ts`、`src/components/dashboard/navConfig.ts` |

## 一、主分區與路由索引

| 一級選單 | 功能頁面 | 路由 | 權限限制 |
| --- | --- | --- | --- |
| 主頁 | 主頁總覽 | `/` | 登入用戶 |
| 設計師選傢俬 | 產品類型 | `/fds/designer/types` | 登入用戶 |
| 設計師選傢俬 | 產品PDF | `/fds/designer/pdf` | 登入用戶 |
| 設計師選傢俬 | 常用傢俬 | `/fds/designer/common` | 登入用戶 |
| 設計師選傢俬 | 最新產品 | `/fds/designer/latest` | 登入用戶 |
| PM報價 | 報價預算 | `/fds/pm/budget` | 登入用戶 |
| PM報價 | 快速報價 | `/fds/pm/package` | 登入用戶 |
| PM報價 | 簡報生成 | `/fds/pm/presentation` | 登入用戶 |
| 成功案例 | 項目列表 | `/fds/cases/orders` | 登入用戶（即時讀 PMS） |
| 成功案例 | 完工相片 | `/fds/cases/photos` | 登入用戶（即時讀 PMS） |
| 成功案例 | 知名客戶 | `/fds/cases/clients` | 登入用戶（即時讀 PMS） |
| 傢俬報價 | 報價一覽 | `/fds/quote/list` | 登入用戶 |
| 傢俬報價 | 快速報價 | `/quote/quick` | 登入用戶 |
| 傢俬報價 | 報價參考分析 | `/fds/quote/reference` | 登入用戶 |
| 傢俬報價 | 常用傢俬 | `/fds/quote/common` | 登入用戶 |
| 傢俬報價 | 大金額投標 | `/fds/quote/large` | 登入用戶 |
| 傢俬報價 | 報價回收桶 | `/fds/quote/trash` | 登入用戶 |
| 傢俬報價 | 報價單格式設定 | `/fds/quote/format` | 登入用戶 |
| 傢俬報價 | 電郵設定 | `/fds/quote/email-settings` | `admin` / `pm` / `uploader` |
| 傢俬報價 | 圖片庫 | `/fds/quote/photos` | 登入用戶 |
| 廠家目錄 | 邀請廠家 | `/fds/factories/login` | 登入用戶 |
| 廠家目錄 | 廠家目錄 | `/fds/factories` | 登入用戶 |
| 廠家目錄 | 銷售表現 | `/fds/factories/sales` | 登入用戶 |
| 廠家目錄 | RFQ 採購 | `/fds/procurement/rfqs` | `admin` / `uploader` / `pm` |
| 產品管理 | AI 提取審核 | `/fds/products/ai-review` | 登入用戶 |
| 產品管理 | 待處理產品 | `/fds/products/pending` | 登入用戶 |
| 產品管理 | 圖冊 | `/fds/products/catalog` | 登入用戶 |
| 產品管理 | 產品報告 | `/fds/products/report` | 登入用戶 |
| 網上發布 | 產品文案 | `/fds/publish/copywriting` | 登入用戶 |
| 網上發布 | 產品價錢 | `/fds/publish/price` | 登入用戶 |
| 網上發布 | 傢俬組檢查 | `/fds/publish/check` | 登入用戶 |
| 網上發布 | 準備上載 | `/fds/publish/ready` | 登入用戶 |
| 網上發布 | 已上載產品 | `/fds/publish/published` | 登入用戶 |
| 網上發布 | 異常價錢產品 | `/fds/publish/abnormal-price` | 登入用戶 |
| 網上發布 | 整合相似 | `/fds/publish/similar` | 登入用戶 |
| 分析報表 | 報價表現 | `/fds/reports/quote-performance` | 登入用戶 |
| 分析報表 | 廠家報告 | `/fds/reports/factory` | 登入用戶 |
| 分析報表 | 報價單產品報告 | `/fds/reports/product` | 登入用戶 |
| 分析報表 | 運輸及安裝成本 | `/fds/reports/quote-cost` | 登入用戶 |
| 分析報表 | Shopify 上載產品紀錄 | `/fds/reports/upload-log` | `admin` |
| 系統設定 | 用戶管理 | `/fds/settings/users` | `admin` |
| 系統設定 | 登入紀錄 | `/fds/settings/login-history` | `admin` |
| 系統設定 | Shopify 分類 | `/fds/settings/shopify-categories` | 登入用戶 |
| 系統設定 | 產品分類 | `/fds/settings/product-categories` | 登入用戶 |
| 系統設定 | 系統設定 | `/fds/settings/system` | `admin` |
| 系統設定 | 產品說明書 | `/fds/settings/prd` | `admin` |
| 系統設定 | 更新記錄 | `/fds/settings/changelog` | `admin` |
| 系統設定 | 定時自動流程 | `/fds/settings/auto-flows` | `admin` |
| 系統設定 | API + MCP 連接 | `/fds/settings/api-mcp-connections` | `admin` |
| 系統設定 | 每日指令記錄 | `/fds/settings/daily-command-logs` | `admin` |
| 系統設定 | AI用量統計 | `/fds/settings/usage` | `admin` |
| 系統設定 | 開發成本 | `/fds/settings/development-cost` | `admin` |
| 系統設定 | 電郵通知 | `/fds/settings/email` | `admin` |
| 系統設定 | SKP Worker | `/fds/settings/skp-workers` | `admin` / `pm` / `designer` |
| 系統設定 | 意見反饋 | `/fds/settings/feedback` | `admin` |
| 客戶專區 | 報價方案 | `/fds/customer/quote-schemes` | 登入或分享連結 |
| 客戶專區 | 產品搜尋 | `/fds/customer/product-search` | 登入或分享連結 |
| 客戶專區 | 傢俬訂製 | `/fds/customer/custom` | 登入或分享連結 |
| 客戶專區 | 付款+送貨 | `/fds/customer/payment` | 登入或分享連結 |
| 客戶專區 | 訂單狀況 | `/fds/customer/orders` | 登入或分享連結 |
| 客戶專區 | 成功案例 | `/fds/customer/cases` | 登入或分享連結 |
| 客戶專區 | 服務一覽 | `/fds/customer/services` | 登入或分享連結 |
| 客戶專區 | 公司資料 | `/fds/customer/company` | 登入或分享連結 |
| 客戶專區 | 聯絡我們 | `/fds/customer/contact` | 登入或分享連結 |
| 客戶專區 | 機構採購帳號 | `/fds/customer/org-account` | 登入用戶 |
