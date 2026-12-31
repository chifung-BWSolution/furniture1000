# RFQ 採購

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/procurement/rfqs`、`/fds/procurement/rfqs/new`、`/fds/procurement/rfqs/:id` |
| 一級選單 | 廠家目錄 → RFQ 採購（限 `admin`／`uploader`／`pm`；`/fds/procurement/rfqs/new`、`/fds/procurement/rfqs/:id` 為隱藏子頁） |
| 主要檔案 | `src/components/dashboard/RfqListView.tsx`、`src/components/dashboard/RfqEditorView.tsx`、`src/components/dashboard/RfqDetailView.tsx`、`src/components/dashboard/RfqQuotePickerModal.tsx`、`src/lib/rfq.ts`、`supabase/migrations/20261116120000_fds25_rfq_schema.sql`、`supabase/migrations/20261116130000_fds25_rfq_rpc.sql` |

---

## 1. 角色與權限

- 側欄 `fds2-procurement-rfqs`（RFQ 採購）設 `visibleTo: ['admin','uploader','pm']`；`fds2-procurement-rfq-new`、`fds2-procurement-rfq-detail` 為 `hidden: true` 並由 `NAV_ACTIVE_EQUIVALENTS` 讓側欄保持高亮「RFQ 採購」。`AppShell` 沒有為這三個 view 加硬守衛，直接開 URL 仍會載入元件。
- 真正授權在 Postgres RPC（全部 SECURITY DEFINER，表 RLS 全關，只允許 service_role 直接讀寫）：
  - `fds_rfq_list`、`fds_rfq_detail`、`fds_rfq_save_draft`、`fds_rfq_publish`、`fds_rfq_revise`、`fds_rfq_invite_factory`、`fds_rfq_issue_link`、`fds_rfq_award_line`、`fds_rfq_no_award_line`：`bwf_assert_role(['admin','uploader','pm'])`。
  - `fds_rfq_reveal`（提前揭標）、`fds_rfq_cancel`、`fds_rfq_reopen_line`：只限 `admin`。
  - 無權限回 `permission_denied`，前端顯示「沒有權限執行這個動作。」
- 詳情頁的「提前揭標」「取消 RFQ」「重開此行」按鈕只在 `profileRole==='admin'` 時顯示；「定標」與「此行不定標」只要求目前狀態為已揭標且 `open`／`review`，由 admin／uploader／pm 操作，後端同樣只允許這三個角色。
- `fds_rfq_open_by_token`、`fds_rfq_submit_by_token`、`fds_rfq_withdraw_by_token` 開放 `anon` 與 `authenticated`，憑 token 存取，是廠家邀請頁專用（見「RFQ 邀請頁」文件）。
- 列表頁底部明示：欄位只顯示詢價進度，未揭標前任何角色都看不到回價單價（SQL 亦如此裁剪）。

---

## 2. 功能說明（現狀）

### 列表（`/fds/procurement/rfqs`）

- `listRfqs(status)` 呼叫 `fds_rfq_list(p_status)`；回傳列含 `rfq_no`、標題、幣別、`stored_status` 與換算後 `status`、`revision`、截止、密封狀態、建立者、`item_count`、`invitation_count`、`submitted_factory_count`、`resolved_item_count`。SQL 最多 300 列，按 created_at 倒序。
- 狀態篩選 chips：全部／草稿／進行中／評審中／已定標／不定標／已取消；刷新按鈕；「建立 RFQ」導向 `/fds/procurement/rfqs/new`。整列可點擊或按 Enter／Space 進入 `/fds/procurement/rfqs/:id`。空資料顯示「還沒有 RFQ」。錯誤顯示紅色區塊。
- `effective_status`：表頭仍是 `open` 但 `close_at <= now()` 時，列表與詳情顯示為 `review`（不改資料列）；逾時不會自動改成 stored `review`。

### 建立／編輯（`/fds/procurement/rfqs/new` 及詳情內嵌編輯）

- 基本資料：標題（必填、最長 300）、幣別（CNY／HKD／USD；亦可沿用既有值）、截止時間（香港時間 `datetime-local`，儲存轉 ISO）、備註（可空）。發布時截止時間必填且必須在未來；草稿階段可空。
- 項目表：可「新增一行」手動填名稱（必填）、型號、數量（>0）、單位、規格、尺寸、參考圖 URL；「從報價加入」開 `RfqQuotePickerModal`（查 `bwf_quote` 最近 100 個版本，選版本後讀 `bwf_quote_item`，排除 `is_section_title` 與空名稱，預設全選；只複製名稱、型號、數量、單位、尺寸、規格、參考圖、`product_id`、`source_quote_item_id`，不複製售價／成本／毛利；`source_quote_id` 記該 quote 的 uuid）。「從產品目錄加入」用 `ProductSelectorModal`，把 name、sku、材質／顏色／備註、尺寸、主圖、product_id 映射成項目列。加入時若只有一列空白預設列會先移除。
- 受邀廠家（建立／草稿模式）：由 edge 廠家名單載入下拉（顯示名稱與代號），「加入廠家」以 `factory_id` 去重並存 `factory_name`（去掉名稱前「1.」這類排序前綴）；可移除。發布前至少一家；修訂模式沿用同一批廠家且不可增減（UI 只顯示 Badge；後端 revise 舊修訂受邀廠整批複製到新修訂）。
- 驗證（前端即時擋下並顯示紅色錯誤）：標題必填、幣別三位大寫英文字、發布或修訂需截止時間、至少一行、每行名稱必填且數量 >0、非修訂需至少一家廠家。
- 「儲存草稿」→ `fds_rfq_save_draft`（新建回 `id`、`rfq_no`，編號 `RFQ-{香港年份}-{四位流水}`；修改草稿會刪除該修訂的 items/invitations 再整批寫入，保留表頭與編號）。「儲存並發布」→ 先存草稿再 `fds_rfq_publish`；發布失敗時提示已存草稿但未發布並轉去詳情。成功 toast「RFQ 已發布」，提示自行複製每家連結。
- 詳情頁「編輯草稿」載入同一 EditorView（mode=draft，儲存改呼叫 save_draft 更新）；「修改（升修訂）」只用於 open／review 狀態：呼叫 `fds_rfq_revise`，要求無 active 定標（否則 `award_exists`）、截止時間在未來、至少一行、幣別不可改（`currency_locked`）；成功後 `revision+1`、狀態回 `open`，新增一整組新修訂 items 與 invitations，**所有舊邀請 token 即時撤銷**，提示要為每家廠重新複製連結。舊修訂 submissions 只保留為歷史（不能定標）。
- 詳情頁在 `open` 狀態可「只加一家廠（不升修訂）」：`fds_rfq_invite_factory` 要求 effective status 仍為 open（否則 `deadline_passed`），以目前 revision upsert 邀請，不影響其他廠已提交回價。

### 詳情（`/fds/procurement/rfqs/:id`）

- `getRfqDetail(id)` 呼叫 `fds_rfq_detail`，回傳 `rfq`（含 `status` 與 `stored_status`、`sealed`、`revealed`、`reveal_reason`、`cancel_reason`、`server_now`）、`counts`、`items`（含 `resolution`、`award`）、`invitations`、`submissions`、`history`、`awards`、`catalog_prices`、`events`（最多 60 條）。路徑無 id 或 RPC 錯誤時顯示錯誤區與「返回 RFQ 列表」。
- 標頭：標題、狀態 Badge、`rfq_no`、`R{revision}`、封標中／已揭標 Badge；副標題顯示幣別、截止時間、建立者。區塊顯示取消原因、提前揭標時間與原因。統計卡：項目、受邀廠家、已回價廠家、已決定行。
- 按鈕規則：`draft` 可編輯草稿、發布；`open`／`review` 可修改（升修訂）；`admin` 且未揭標且 open／review 可提前揭標；`admin` 且 open／review／awarded／not_awarded 可取消整張；`revealed` 且 open／review 才可定標。
- **提前揭標**：`fds_rfq_reveal(id, reason)`，原因必填（最長 2000）；把 `sealed_bid=false`、`revealed_at=now`、記 reason 與事件；截止時間不變、截止前仍可提交。只寫一次（已 revealed 再按不會重複記）。
- **取消 RFQ**：`fds_rfq_cancel(id, reason)` 原因必填；表頭改 `cancelled`、所有 active 定標改 `cancelled` 並記 `cancelled_at`、寫事件；重複取消回原本狀態；`draft` 不能取消（`rfq_not_draft`）。取消後不能提交、不能定標、不能產生連結。
- **邀請連結表**：每列顯示廠家、邀請狀態（未提交／已提交／已撤回）、最新提交版本、已報行數、最近提交時間。`status` 為 `draft` 或 `cancelled` 時「產生連結」disabled；按鈕按 `has_active_token` 顯示「重新產生連結」或「產生連結」。`issueRfqLink()` → `fds_rfq_issue_link`，會先撤銷該邀請所有未撤銷 token，再產生 32 bytes 十六進位 token（64 字元），資料庫只存 SHA-256，有效期為 `greatest(close_at, now()) + 30 days`；明文只在回傳顯示一次。前端組成 `${origin}/rfq/invite/${token}`，自動複製並開 Modal「廠家回價連結」，提示重新產生會令上一條即時失效、複製不等於已送達。`draft`／`cancelled` 或修訂不符時會 error（`rfq_not_draft`／`revision_mismatch`）。
- **比價與按行定標**：每行一張卡（參考圖用 `LoadingImage`、名稱、型號、數量、尺寸、規格、來源報價標記、目前 resolution Badge）；每行一張廠家比較表（廠家、版本、已報行數、單價、交期、有效期、MOQ、包裝、體積、替代／備註、定標）。**封標期間**（`rfq.sealed===true`）單價顯示鎖頭「封標」，交期／有效期／MOQ／包裝／體積／替代備註全部顯示「—」；後端 `fds_rfq_detail` 在未揭標時連 `submissions.items`、總額都不回傳，只回 `quoted_item_count`。已揭標才顯示實際欄位；MOQ 高於項目數量加註「高於數量」（僅提示，不阻止）。
- **定標**：每行每廠只有在 `canAward`、行 `open`、該廠已提交、有該行明細、非 `no_quote` 且有 `unit_price` 時顯示「定標」；開原因 Modal（必填），呼叫 `fds_rfq_award_line(id, item_id, submission_id, reason)`。後端要求已揭標、行未決定、submission 屬同 RFQ／revision／status submitted、且必須是該邀請最新 submitted 版本（否則 `award_version_stale`）、行有有效單價；寫 `fds_rfq_awards`（同一行只可有一個 active）與事件。定標價只留在 RFQ，不寫入目錄價或客戶報價。
- **不定標**：行 `open` 且 `canAward` 時可「此行不定標」，原因必填，寫 `resolution=no_award`、`resolution_reason` 與事件。
- **重開此行**：`admin` 且行已決定時可重開，原因必填；active award 改 `reopened`（記 reopened_by／at／reason），行回到 `open`；若表頭已 awarded／not_awarded，會按截止時間改回 review 或 open；歷史不刪。
- **表頭狀態流轉**：所有行都已決定時 `fds_rfq_refresh_header` 把表頭設為 `awarded`（有定標行）或 `not_awarded`（全不定標）。新增／定標／不定標後重新計算。
- **歷史目錄價**：每行底部顯示 `fds_rfq_detail` 回傳的 `catalog_prices`（來源 `supplier_prices`，條件為該 product_id 屬本修訂項目且 factory_id 屬本修訂受邀廠、cost_price 非空，最多 500 筆），顯示廠家、quote_year、成本價、單位；只作參考，不影響客戶報價。手填行沒有 product_id 時顯示「手填行沒有 product_id」。
- **舊修訂回價**：`history` 列出 revision < 目前的提交／撤回紀錄（只作紀錄，不能定標）。**事件紀錄**：可展開的 `<details>`，以中文標籤顯示 draft_created、published、revised、factory_invited、link_issued、submitted、withdrawn、revealed、line_awarded、line_not_awarded、line_reopened、cancelled，含時間、actor_email、原因。詳情頁所有按鈕動作完成後重新 `getRfqDetail`。

---

## 3. 流程

```
建立 RFQ（/fds/procurement/rfqs/new）
  → 填標題／幣別／截止／備註
  → 手填項目，或從報價加入（只複製資料、不帶價格），或從產品目錄加入
  → 加入受邀廠家（至少一家）
  → 儲存草稿：fds_rfq_save_draft → 回 rfq_no → 導向 /fds/procurement/rfqs/:id
  → 儲存並發布：save_draft → fds_rfq_publish
       驗證失敗：close_required／items_required／invitation_required → 顯示錯誤
       → 成功：status=open、revision=1；提示自行複製每家連結

詳情頁邀標
  → 每家廠按「產生連結」→ fds_rfq_issue_link
       撤銷該邀請舊 token → 新 token（只存 hash）→ 明文連結顯示一次並複製
       失敗：draft/cancelled（rfq_not_draft）、修訂不符（revision_mismatch）
  → 自行傳給廠家（系統不寄信）

廠家回覆（見 RFQ 邀請頁）
  → 匿名提交／撤回 → 詳情頁 invitation 狀態與已報行數更新
  → 截止前：sealed=true，詳情不顯示單價／總額，只顯示封標
  → 截止後自動 effective status=review 且 revealed=true

評審與定標
  → admin 可提前揭標（需原因）→ revealed=true
  → admin/uploader/pm 逐行「定標」（需原因）或「此行不定標」
       定標校驗：已揭標、行 open、最新 submitted 版本、該行有有效單價
       失敗：sealed／line_already_resolved／award_version_stale／empty_submission
  → 所有行決定 → 表頭自動 awarded 或 not_awarded
  → admin 可「重開此行」（需原因），行回 open，表頭按截止時間回 open/review
  → admin 可「取消 RFQ」（需原因），所有 active 定標取消

需要改項目／數量時（open/review，且未有 active 定標）
  → 「修改（升修訂）」→ fds_rfq_revise → revision+1、狀態回 open
  → 所有舊連結即時失效，需重新為每家廠產生連結
  → 舊修訂回價只保留在「舊修訂回價」紀錄，不能定標
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `fds_rfqs` | id、rfq_no（唯一）、title、currency、status（draft／open／review／awarded／not_awarded／cancelled）、revision、close_at、sealed_bid、revealed_at、reveal_reason、source_quote_id（→ `bwf_quote`）、notes、cancel_reason、published_at、created_by／email、時間戳 |
| `fds_rfq_items` | rfq_id、revision（草稿 0、發布 1、每次修訂新一組）、sort_order、name、model、quantity、unit、specifications、dimensions、image_url、product_id（→ `products`）、source_quote_id／source_quote_item_id（→ `bwf_quote`／`bwf_quote_item`）、resolution（open／awarded／no_award）、resolution_reason、resolved_at／by |
| `fds_rfq_invitations` | rfq_id、revision、factory_id、factory_name、contact_email、status（invited／submitted／withdrawn），唯一鍵 (rfq_id, revision, factory_id) |
| `fds_rfq_invitation_tokens` | invitation_id、token_hash（唯一、64 字元 SHA-256）、expires_at、revoked_at、created_by／email、created_at |
| `fds_rfq_submissions` | rfq_id、invitation_id、factory_id、revision、version、status（submitted／withdrawn）、receipt_code（唯一）、content_hash、idempotency_key、submitter_email、submitted_at、withdrawn_at；唯一 (invitation_id, version) 及 (invitation_id, idempotency_key) |
| `fds_rfq_submission_items` | submission_id、rfq_item_id、unit_price（≥0）、no_quote、lead_time_days、validity_days、moq、package_qty、volume、alternate_product_id、alternate_text、note |
| `fds_rfq_awards` | 定標快照：rfq_id、rfq_item_id、invitation_id、submission_id、submission_item_id、factory_id／name、version、unit_price、currency、quantity、reason、status（active／reopened／cancelled）、awarded_by／email／at、reopened_by／email／at／reason、cancelled_at；partial unique index 保證每行只有一個 active |
| `fds_rfq_events` | rfq_id、rfq_item_id、invitation_id、event_type、actor_kind（staff／supplier／link／system）、actor_email、actor_user_id、detail jsonb、created_at |
| `fds_rfq_number_seq` | 每年流水，upsert 保證 RFQ 編號不重號 |
| `fds_rfq_list`／`fds_rfq_detail`／`fds_rfq_save_draft`／`fds_rfq_publish`／`fds_rfq_revise`／`fds_rfq_invite_factory`／`fds_rfq_issue_link`／`fds_rfq_reveal`／`fds_rfq_cancel`／`fds_rfq_reopen_line`／`fds_rfq_award_line`／`fds_rfq_no_award_line` | 職員端 RPC；前端 `src/lib/rfq.ts` 呼叫，`rfqErrorText()` 把錯誤碼映射成中文提示 |
| `bwf_quote`／`bwf_quote_item` | 報價加入器的來源；只讀取名稱／型號／數量／單位／規格／尺寸／圖片等，不讀價格 |
| `supplier_prices` | 詳情「歷史目錄價」來源，只在 `fds_rfq_detail` 內按受邀廠與 product_id 限縮讀取 |
| edge 廠家名單 `supabase-functions-fetch-manufacturer-directory` | 編輯器／詳情「加入廠家」下拉來源（經 `loadDirectoryFactories`，角色限 admin／uploader／designer／pm） |

---

## 5. 已知限制 / 【未實現】

- 第一期不代發邀請電郵／通知；只產生連結由職員自行傳送。列表與詳情都不顯示邀請是否已讀取或送達。
- 連結有效期為截止後再加 30 天（或產生當下起 30 天，以較晚者為準）；截止後連結仍可開啟但只讀，不能提交或撤回。
- 發布後幣別凍結，要改幣別只能另開一張；已存在 active 定標的 RFQ 不能升修訂（需 admin 先重開該行）。
- 一張 RFQ 只顯示目前 revision 的項目／邀請／回價；舊修訂只保留歷史列表，不能在其上定標。
- 新增受邀廠只允許在 `open` 狀態；截止後或已進入 review 不能只加一家，需另升修訂（但有 active 定標時不可）。詳情頁只提供「只加一家」，移除或修改受邀廠要回草稿／修訂。
- 詳情頁沒有附件上傳欄位，也沒有把定標價寫回產品目錄或客戶報價的功能（設計如此）。
- 列表最多 300 列；事件紀錄最多 60 條；詳情所有 RPC 寫入都在 Postgres 內，前端只負責顯示錯誤碼對應訊息。
- 目前原始碼未見其他規劃中的新功能。

---

## 6. 相關 plans（可選）

- `docs/prd/FDS-Supplier-RFQ-DeepSeek開發交接-PRD.md`
- `docs/prd/FDS-Supplier-RFQ-交付狀態.md`
