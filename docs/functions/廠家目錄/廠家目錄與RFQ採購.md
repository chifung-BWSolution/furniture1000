# 廠家目錄與 RFQ 採購

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/factories` |
| 一級選單 | 廠家目錄 → 廠家目錄 |
| 主要檔案 | `src/components/dashboard/ManufacturerDirectoryView.tsx`、`src/components/dashboard/RfqListView.tsx` |

## 功能說明

- 集中管理廠家資料、銷售表現與供應商原始文件上傳（私有 bucket `supplier-documents`）。
- 支援向廠家發送邀請連結與管理 RFQ 採購詢價單（限 `admin` / `uploader` / `pm`）。
