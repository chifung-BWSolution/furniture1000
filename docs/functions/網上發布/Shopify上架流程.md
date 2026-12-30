# Shopify 上架流程

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/publish/copywriting` |
| 一級選單 | 網上發布 → 產品文案 |
| 主要檔案 | `src/components/dashboard/PublishCopywritingView.tsx`、`src/components/dashboard/FurnitureGroupCheckView.tsx` |

## 功能說明

- 涵蓋產品文案、產品價錢、傢俬組檢查、準備上載、已上載產品、異常價錢產品與整合相似流程。
- 退回產品至文案階段屬非破壞性操作（保留 `in_shopify_queue=true` 與既有 `ready_to_shopify` 資料）。
- 上傳 Shopify 呼叫 `supabase-functions-publish-to-shopify`；Access Token 由每小時排程 `shopify-token-hourly-refresh` 自動刷新。
