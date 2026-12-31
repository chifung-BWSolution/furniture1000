# 專業說明 PDF

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/pm/pro-pdf` |
| 一級選單 | 無側欄選單（實際入口：簡報生成完成卡片「開啟專業 PDF 頁」、BWA 詢價頁以 `?inquiry=` handoff） |
| 主要檔案 | `src/components/dashboard/ProPdfView.tsx`、`src/content/bwaPm.ts`、`src/lib/canvaNativeDesign.ts`、`src/lib/bwaFurnitureInquiry.ts` |

---

## 1. 角色與權限

- **介面可見性**：`navConfig.ts` 沒有為 `/fds/pm/pro-pdf` 掛側欄項目（`fds2-pm-pro-pdf` 只在路由表與 `AppShell` 白名單中）；任何人開啟 `/fds/pm/pro-pdf` 都看到頁面外殼，可自行輸入標題、客戶、工程編號、說明，但沒有 `inquiry` 或無權讀取時不會有項目表格。
- **讀取權限**：詢價資料經 RPC `bwa_get_furniture_inquiry`（security definer）讀取。RPC 允許 `admin`／`uploader`（可讀全部）或 `pm`（只可讀自己 `created_by` 的詢價）；其他角色回 42501，`inquiryErrorMessage` 顯示「沒有權限。」。查無資料回 null，頁面顯示「找不到這張詢價。」。資料表 `bwa_furniture_inquiry`／`bwa_furniture_inquiry_item` 的 SELECT 同樣只限 admin／uploader，或 pm 讀自己建立的列。
- **BWF 回覆**：只有 admin／uploader 可透過 `bwf_reply_furniture_inquiry`（`BwfInquiryReplyPanel`，嵌在傢俬報價一覽頁）填回賣價與把狀態由 `sent` 改 `replied`；BWA PM 端只讀回覆後的 `returned_unit_price`。
- **資料範圍**：只輸出 BWA 送出的傢俬項目（`name`、`spec`、`quantity`、`unit`）與 BWF 回覆的賣價（`returned_unit_price`）；不含成本、廠家、毛利（RPC 回傳欄位與 `bwf_reply_furniture_inquiry` 的 `cost_not_accepted` 檢查雙重確保）。

## 2. 功能說明（現狀）

- **入口與查詢參數**：`proPdfHandoffPath(brief)` 產生 `/fds/pm/pro-pdf?briefTitle=<標題>&client=<客戶>&project=<專案>&purpose=<說明>`（空字串不帶）；由簡報生成完成後的「開啟專業 PDF 頁」連結帶入。頁面另支援 `inquiry=<詢價 uuid>`：有值時呼叫 `getFurnitureInquiry(inquiry)`，成功後載入標題（若空白用 `bwa_project_name`）、工程編號（若空白用 `bwa_project_ref`），並顯示狀態與項目表。`briefTitle`、`client`、`project`、`purpose` 只作初始文字，四個欄位可在頁面直接修改（標題、客戶、工程編號為單行輸入，說明為多行）。
- **版面**：
  - 頁首（`print:hidden`）：標題輸入、客戶輸入、工程編號輸入、說明 textarea、「列印／存成 PDF」按鈕（`window.print()`），以及載入錯誤訊息。
  - 文件區塊一：品牌字樣 `BWA`（`BWA_PM_BRAND.brandName`）、標題（未填顯示「傢俬詢價」）、客戶與工程編號、詢價狀態（`inquiryStatusLabel`：草稿／已送交 BWF／BWF 已回覆賣價）、說明。
  - 文件區塊二「傢俬項目與 BWF 賣價」：有 `inquiry` 時列出每個詢價項目的名稱、規格、數量＋單位、BWF 賣價（`returned_unit_price` 為 null／NaN 顯示「未回覆」，否則 `HK$ <金額>`）；有 `note` 時在表格下方顯示。
  - 沒有 `inquiry`（或尚未載入）時顯示提示「先從詢價頁打開。金額只會是 BWF 回覆的賣價。」，沒有表格。
- **列印／存 PDF**：只呼叫瀏覽器列印；列印樣式把頁首工具列隱藏、去掉卡片邊框與陰影、放寬頁面留白（`print:*` class）。沒有伺服器端 PDF 產生、沒有下載按鈕、沒有 email／分享。
- **與其他頁的關係**：
  - 簡報生成完成卡片提供 handoff 連結（見「簡報生成」文件）。
  - BWA 詢價頁負責建立／送出詢價（`bwaFurnitureInquiry.ts` 有 `saveFurnitureInquiry`、`sendFurnitureInquiry` RPC），但**本 repo 未見任何畫面把 `inquiry` 參數帶到 `/fds/pm/pro-pdf`**；`pmInquiryPath` 現時只被 `PmBudgetView` 用於 `/fds/pm/quick?quote=`。BWA 端 handoff 以外部頁面為準。

## 3. 流程

```
簡報生成完成卡片「開啟專業 PDF 頁」
  → /fds/pm/pro-pdf?briefTitle=&client=&project=&purpose=
      → 只顯示標題、客戶、工程編號、說明（無項目表）
  （或 BWA 詢價頁）→ /fds/pm/pro-pdf?inquiry=<uuid>
      → RPC bwa_get_furniture_inquiry
          ├─ 無權限／失敗：顯示錯誤訊息（「沒有權限。」「詢價暫時不能使用…」）
          ├─ 查無：顯示「找不到這張詢價。」
          └─ 成功：填標題／工程編號（如空）、狀態、項目表（名稱、規格、數量、賣價）
  → 可即時修改標題／客戶／工程編號／說明
  → 按「列印／存成 PDF」→ 瀏覽器列印／另存 PDF
      └─ 取消列印或瀏覽器不支援：不產生檔案，頁面狀態不變
```

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `bwa_furniture_inquiry` | `id`、`bwa_project_ref`、`bwa_project_name`、`bwa_pitching_id`、`bwa_project_id`、`note`、`status`（draft／sent／replied）、`sent_at`、`replied_at`、`created_by`、`created_at` |
| `bwa_furniture_inquiry_item` | `id`、`inquiry_id`、`sort_order`、`name`、`spec`、`quantity`、`unit`、`returned_unit_price`（BWF 回覆賣價，可為 null） |
| RPC `bwa_get_furniture_inquiry(p_id)` | 回傳詢價明細 JSON（含 status、項目）；pm 只能讀自己建立的列；admin／uploader 可讀全部 |
| RPC `bwa_list_furniture_inquiries` / `bwa_save_furniture_inquiry` / `bwa_send_furniture_inquiry` | 列表、儲存草稿、送出（pm 自己建立、狀態 draft → sent）；本頁只用到 `bwa_get_furniture_inquiry` |
| RPC `bwf_reply_furniture_inquiry` | BWF（admin／uploader）回覆賣價，狀態 sent／replied → replied；拒絕 `cost_price`、`factory_name`、`margin` 等鍵 |
| `src/lib/bwaFurnitureInquiry.ts` | `getFurnitureInquiry`、`inquiryErrorMessage`、`inquiryStatusLabel`；錯誤碼 42P01／42703／PGRST202／PGRST204 等轉為「詢價暫時不能使用。已保存的資料沒有被改動。」 |
| `proPdfHandoffPath` | `src/lib/canvaNativeDesign.ts` 產生 query（`briefTitle`、`client`、`project`、`purpose`） |
| `BWA_PM_BRAND` | `src/content/bwaPm.ts`，品牌字樣 `BWA` |

## 5. 已知限制 / 【未實現】

- 只有瀏覽器列印，沒有系統產生的 PDF 檔、沒有 QR 碼、沒有頁碼排版或範本選擇；列印結果依瀏覽器設定。
- 沒有 `inquiry` 時頁面只有文字欄位，沒有項目表；本 repo 未見 BWA 詢價建立頁或帶 `inquiry` 的連結，需由外部 handoff 提供。
- 未回覆賣價的項目顯示「未回覆」，沒有填寫或修改賣價的介面（回覆只在 BWF 的 `BwfInquiryReplyPanel`）。
- 規格、數量可顯示但不能在本頁修改；狀態只能由詢價流程與 BWF 回覆改變。
- 目前原始碼未見相關規劃的新功能。

## 6. 相關 plans（可選）

- `docs/prd/FDS-2.0-需求規格.md`（R5.2 專業說明 PDF）
- `docs/prd/FDS-2.1-完整需求規格.md`（PM報價分工與專業說明 PDF）
