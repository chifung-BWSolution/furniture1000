# AI 提取審核與待處理產品

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/products/ai-review` |
| 一級選單 | 產品管理 → AI 提取審核 |
| 主要檔案 | `src/components/dashboard/ExtractionReviewView.tsx`、`src/components/dashboard/ListedProductsView.tsx` |

## 功能說明

- 供應商 PDF 經 `supabase-functions-process-jobs` 分批抽字、分類、OCR（xAI Grok）與結構化（Gemini），結果保存於 `extraction_items.raw_json`。
- 人工修正寫入 `corrected_json`，只有審核通過的項目才會經 `fds_import_extracted_products` 寫入產品與正式報價表。
