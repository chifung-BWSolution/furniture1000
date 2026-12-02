# 報價參考以圖搜尋評估

每一列是「用一張過往報價圖當查詢，排除它自己那張報價之後的前 5 名」。

`label` 由看過圖片的人填寫：

| 值 | 意思 |
|---|---|
| 0 | 不相關 |
| 1 | 有點像，可以當參考 |
| 2 | 外觀接近，值得拿來報價 |

先產生未標註的清單：

```powershell
node scripts/quote-image-eval.mjs --sample eval/quote-image-eval.csv
```

標完再計分：

```powershell
node scripts/quote-image-eval.mjs --score eval/quote-image-eval.csv
```

門檻在有標註之前維持設計書的臨時規則：最高分低於 0.45，或前幾名幾乎一樣高，就顯示「沒有足夠接近的圖片」。
