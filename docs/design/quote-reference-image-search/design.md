# 報價參考分析 —「以圖搜尋」模組 UI 重新設計

- 對照版本：`origin/main` = `b3af1ccb`（與本機 HEAD 相同）
- 涉及檔案：`src/components/dashboard/QuoteReferenceSetup.tsx`（**只改前端**）
- 設計圖：
  - `quote-ref-image-search-before-after.png`（現況 vs 方案）
  - `quote-ref-image-search-states.png`（四種狀態＋按鈕層級）

## 1. 從第一性原理看這個模組

使用者來「報價參考分析」只有一個目的：**用一張照片，找回外觀接近的過往報價**。

所以這個模組的職責是「收一張圖」這個**條件輸入**，不是功能介紹頁。現況卻同時出現三個同級動作：

1. `選擇圖片`（真正的任務）
2. `立即補建`（管理員的索引維護，卻放在選圖流程中）
3. 底部 `搜尋相符報價`（全區主 CTA）

再加上「拖入、貼上，或」被按鈕切斷、選圖後只有一行小字混著索引與結果數量，整個區塊的主次與狀態都不清楚。

## 2. 設計方案（方案 A）

### 結構

```
以圖搜尋                              ← 13px semibold + ImagePlus icon
上傳圖片，找出外觀相近的報價            ← 11px muted
┌ 虛線區（整塊可點 / 可拖放）────────┐
│ [icon] 選擇圖片                    │   ← 13px medium primary
│        或拖入、貼上圖片             │   ← 11px muted
└───────────────────────────────────┘
圖片索引 1,284 / 1,300        補建     ← 11px，僅管理員＋索引未完成
```

- 整塊虛線區就是按鈕：點擊、拖入、貼上都可以；選圖後**自動搜尋**（沿用現有行為）。
- 索引維護降級為頁腳文字連結，不再與選圖同級；索引完成或非管理員時整行不出現。
- 選圖後同一個框變成：`縮圖（40）＋檔名（truncate）＋狀態`，右側 X 只移除圖片。
- 狀態文字（處理圖片／分析圖片／搜尋／找到 N 份相似報價）留在原位，用 `aria-live` 播報。
- 錯誤（格式不支援、搜尋失敗）就地以 11px destructive 顯示，不開對話框。
- 「新增組別」改為 40×40 icon button，讓「搜尋組別」下拉有完整寬度（現況會被截成「未選類…」）。

### 四種重量

| 層級 | 元件 | 說明 |
| --- | --- | --- |
| 主要 | 底部全寬 `搜尋相符報價` | 唯一的 primary；只有要重跑條件時才按 |
| 區內 | 整塊虛線區 | 選圖即搜尋，鍵盤 Enter/Space 可操作 |
| 維護 | 頁腳 11px `補建` | 僅 `canManage` 且 `ready < total` |
| 破壞 | 縮圖右側 X | 只在已選圖片時出現，只清圖片不動其他條件 |

### 尺寸

- 左欄實際寬 200–307px（隨視窗），200px 已實測不破版：
  - 副標題縮短為「上傳圖片，找出外觀相近的報價」以單行收納
  - 檔名 truncate；狀態文字在檔名下一行、不受 X 擠壓
- 模組高：空白 97px / 已選 100px（1x，不含索引頁腳）
- 觸控區 ≥ 54px；X 視覺 22px
- 全部使用現有 token 與元件：`Button`、`LoadingImage`、`lucide-react`；不加依賴

## 3. 實作（已套用）

### 3.1 取代 `QuoteReferenceSetup.tsx` 現有 `imageEnabled` 區塊（約 L1073–1139）

```tsx
{imageEnabled && (
  <div className="col-span-full">
    <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
      <ImagePlus className="size-3.5 text-primary" aria-hidden="true" />
      以圖搜尋
    </h3>
    <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
      上傳圖片，找出外觀相近的報價
    </p>

    {!imageFile ? (
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        onDragOver={handleImageDragOver}
        onDragLeave={handleImageDragLeave}
        onDrop={handleImageDrop}
        className={cn(
          'mt-2 flex w-full items-center gap-2.5 rounded-lg border border-dashed px-2.5 py-2.5 text-left transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
          dragActive
            ? 'border-primary bg-primary/10'
            : 'border-border bg-muted/30 hover:border-primary/50 hover:bg-primary/5',
        )}
      >
        <span className="grid size-[34px] shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <ImagePlus className="size-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block text-[13px] font-medium leading-tight text-primary">選擇圖片</span>
          <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
            {dragActive ? '放開即可開始搜尋' : '或拖入、貼上圖片'}
          </span>
        </span>
      </button>
    ) : (
      <div
        className={cn(
          'mt-2 rounded-lg border border-dashed px-2.5 py-2 transition-colors',
          dragActive ? 'border-primary bg-primary/10' : 'border-border bg-muted/30',
        )}
        onDragOver={handleImageDragOver}
        onDragLeave={handleImageDragLeave}
        onDrop={handleImageDrop}
      >
        <div className="flex items-center gap-2.5">
          <span className="size-10 shrink-0 overflow-hidden rounded-md border bg-background">
            {previewUrl && <LoadingImage src={previewUrl} alt="" className="h-10 w-10" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <p className="min-w-0 flex-1 truncate text-xs font-medium" title={imageFile.name}>
                {imageFile.name}
              </p>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                aria-label="移除圖片"
                onClick={clearImage}
              >
                <X className="size-3.5" />
              </Button>
            </div>
            <p className="mt-0.5 flex items-center gap-1 text-[11px] leading-4 text-muted-foreground" aria-live="polite">
              {imageBusy && <Loader2 className="size-3 shrink-0 animate-spin text-primary" aria-hidden="true" />}
              {imageBusy
                ? phase === 'compressing'
                  ? '正在處理圖片…'
                  : phase === 'searching'
                    ? '正在搜尋…'
                    : '正在分析圖片…'
                : phase === 'done' && results
                  ? `找到 ${results.length} 份相似報價`
                  : '已選圖片'}
            </p>
          </div>
        </div>
      </div>
    )}

    <input
      ref={fileInputRef}
      type="file"
      className="sr-only"
      accept="image/jpeg,image/png,image/webp"
      capture="environment"
      onChange={(event) => {
        chooseImageFile(event.target.files?.[0]);
        event.target.value = '';
      }}
    />

    {imageError && (
      <p role="alert" className="mt-1.5 flex items-start gap-1 text-[11px] leading-4 text-destructive">
        <AlertCircle className="mt-px size-3 shrink-0" aria-hidden="true" />
        {imageError}
      </p>
    )}

    {imageStatus?.canManage && imageStatus.ready < imageStatus.total && (
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
        <span>
          圖片索引 {imageStatus.ready.toLocaleString('zh-Hant')} / {imageStatus.total.toLocaleString('zh-Hant')}
        </span>
        <button
          type="button"
          className="-my-1 shrink-0 py-1 font-medium text-primary hover:underline disabled:opacity-50"
          disabled={enqueuing}
          aria-label="補建圖片索引"
          onClick={() => void rebuildImageIndex()}
        >
          {enqueuing ? '排入中…' : '補建'}
        </button>
      </div>
    )}
  </div>
)}
```

需要新增 import：`AlertCircle`、`type DragEvent`（其餘 `ImagePlus` / `Loader2` / `X` 已存在），以及拖放輔助函式：

```tsx
function handleImageDragOver(event: DragEvent<HTMLElement>) {
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  setDragActive(true);
}

function handleImageDragLeave(event: DragEvent<HTMLElement>) {
  const next = event.relatedTarget;
  if (next instanceof Node && event.currentTarget.contains(next)) return;
  setDragActive(false);
}

function handleImageDrop(event: DragEvent<HTMLElement>) {
  event.preventDefault();
  setDragActive(false);
  chooseImageFile(event.dataTransfer.files?.[0]);
}
```

### 3.2 搜尋組別列（約 L1141–1158）

把「+ 新增組別」文字按鈕改成 40×40 icon button，`Select` 保留 `flex-1`：

```tsx
<Button
  type="button"
  variant="outline"
  className="size-10 shrink-0 p-0 hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
  aria-label="新增組別"
  title="新增組別"
  onClick={addCategoryFilter}
>
  <Plus aria-hidden="true" />
</Button>
```

### 3.3 不改的部分

- 選圖後自動搜尋、`resumeImage`、paste 監聽、快取向量、合併分類結果等行為全部保留。
- 底部主按鈕、結果列表、詳情面板、RPC / Edge Function 一律不動。
- 現有 `imageStatus` 在選圖狀態下的小字索引顯示，改由頁腳統一顯示（只有管理員會看到）。

## 4. 驗證

1. `npm run build`
2. `npm run audit:ui`（沒有新增裸 `<img>` / dialog）
3. 手動檢查：
   - 1280 / 1440 / 1920 三種寬度下左欄 200–307px
   - 點擊整區、拖入、貼上、格式錯誤、移除、重選
   - 管理員 / 非管理員帳號的索引頁腳
   - 選圖後自動搜尋、改條件後按「重新搜尋」

## 5. 已確認

- 方案 A 已實作；`npm run build`、`npm run audit:ui` 通過。
- 索引頁腳只給管理員看（`imageStatus.canManage`）；若日後想讓所有使用者看到覆蓋率，保留文字、隱藏「補建」即可。
- 索引未完成時，頁腳在空白狀態就出現，讓使用者知道有些圖還找不到。
