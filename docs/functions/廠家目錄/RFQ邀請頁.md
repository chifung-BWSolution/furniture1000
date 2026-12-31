# RFQ 邀請頁

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/rfq/invite/:token` |
| 一級選單 | 無側欄選單（實際入口：RFQ 詳情頁發送的廠家邀請連結） |
| 主要檔案 | `src/components/rfq/RfqInvitePage.tsx`、`src/lib/rfq.ts`、`src/App.tsx`、`supabase/migrations/20261116120000_fds25_rfq_schema.sql`、`supabase/migrations/20261116130000_fds25_rfq_rpc.sql` |

---

## 1. 角色與權限

- 路由在 `src/App.tsx` 的頂層 `<Routes>`，**不在 `AppShell` 後台殼內**；沒有側欄、沒有登入守衛。任何人持有連結都可開啟。
- 不要求登入：三條 token RPC `fds_rfq_open_by_token`、`fds_rfq_submit_by_token`、`fds_rfq_withdraw_by_token` 都 grant execute 給 `anon` 與 `authenticated`；表 RLS 全關，token 本身就是憑證。
- token 是 64 字元十六進位（由 `fds_rfq_issue_link` 產生 32 bytes 亂數，DB 只存 SHA-256），連結只屬於該廠家一個修訂；RPC 只回自己邀請對應的 RFQ 與該廠上一次提交的內容，不暴露其他廠的價格或整體比價。
- `fds_rfq_token_context` 一律驗證：token 長度至少 16、hash 存在、`revoked_at is null`、未過期、邀請 `revision` 等於表頭 `revision`、RFQ 狀態不是 `cancelled`。任一條不成立即例外：`token_invalid`（無效／過期／已作廢／整張取消）或 `revision_mismatch`（舊修訂連結）。前端顯示「未能打開這條連結」與「連結無效或已過期」及對應中文錯誤，可「再試一次」。
- 能否提交／撤回由 `fds_rfq_accepts_submission(status, close_at)` 決定：表頭狀態屬 `open`、`review`、`awarded`、`not_awarded` 且 `close_at` 非空且 `close_at > now()`；否則 `can_submit=false`，頁面顯示「已過截止時間」提示並把所有欄位停用。
- 即使尚未揭標，廠家也只看到自己的回價（`my` 與自己的 submission）；不顯示其他廠、不顯示定標價（除了自己行的 decision 狀態）。

---

## 2. 功能說明（現狀）

- 載入：`openRfqByToken(token)` → `fds_rfq_open_by_token`，回傳 `rfq`（rfq_no、title、currency、status、revision、close_at、notes、server_now）、`invitation`（factory_id、factory_name、revision）、`items`、`submission`、`can_submit`。載入中顯示「讀取詢價資料…」；失敗顯示錯誤卡片與重試按鈕。
- 頁首：`FDS Furniture Design Platform` 及「廠家回價」；主卡顯示標題、狀態 Badge、RFQ 編號、受邀廠名、幣別、截止時間（香港時間）、備註（若存在）與提示「這條連結只屬於你廠。你只會看到自己的回價，看不到其他廠的價格」。
- **已提交摘要卡**：若有 `submission`，顯示「已提交 vN」或「已撤回 vN」、回執碼、提交人電郵、提交時間；`can_submit` 且目前為 submitted 時提供「撤回這次回價」。剛提交成功時額外顯示綠色提示「新版本已儲存：vN · 回執 …」。
- **回價項目**：每行顯示圖片（`LoadingImage`）、名稱、型號、數量單位、尺寸、規格、是否曾回價（`my` 為 null 顯示「尚未回價這一行」）、decision Badge（已得標／未中選／此行不採購／未決定）。每行可填：
  - 單價（幣別為 RFQ 幣別；`type=number`、min 0、step any；無報價勾選時 disabled；placeholder 提示 0 也是有效價）
  - 「這一行不報價」Checkbox（勾選會清空單價；提交時該行 `no_quote=true`、`unit_price=null`）
  - 交期（天，整數）、有效期（天，整數）、MOQ、包裝件數、體積（可小數）
  - 替代型號／說明（`alternate_text`）、備註（`note`）
- 前端即時提示：若已回價過且 MOQ 大於詢價數量，顯示「MOQ 高於詢價數量；仍可提交，採購方會看到提示」；上方 Badge「已填 N / 總行數」以非 no_quote 且單價 ≥0 計算。
- **表單暫存**：每行表單、填寫人電郵、幂等鍵分別寫入此瀏覽器 localStorage（key 為 `fds:rfq:<token>:form`／`:email`／`:idem`）。載入時先讀 localStorage，再以伺服器回傳的 `my` 補上未存在的行；換裝置／清瀏覽器資料不會帶走暫存與回執提示。
- **提交**：填寫人電郵必填且符合電郵格式（`^[^@\s]+@[^@\s]+\.[^@\s]+$`，伺服器亦驗）；至少一行有有效單價（0 有效、負數不接受）。提交時把全部行（含空行）送 `submitRfqByToken()` → `fds_rfq_submit_by_token(token, lines, email, idempotencyKey)`。
  - 伺服器先驗證全部行，有任何一行不合格不寫入：`rfq_item_id` 必屬本 RFQ 本修訂、不得重複、負單價回 `negative_price`、`no_quote` 為真時單價強制 null、至少一個有效單價否則 `empty_submission`；電郵不合法回 `invalid_email`；已過截止回 `deadline_passed`。
  - 幂等：同一 `invitation_id + idempotency_key` 重試會回傳同一筆 submission（`duplicate:true`、同 version／回執），不新增版本。前端成功後清除幂等鍵與 localStorage 的 `:idem`。
  - 成功時版本號 = 該邀請現有最大 version + 1，回執碼格式 `R-{rfq_no}-V{version}-{6碼大寫}`, 內容 hash 由正規化 JSON 計算；新增 `fds_rfq_submissions` 與 `fds_rfq_submission_items`、更新邀請 `status='submitted'`、寫事件 `submitted`（actor_kind=link）。toast「已提交 vN」與回執碼，重新載入頁面資料。
- **撤回**：按「撤回這次回價」→ 共用 `confirm()` 對話框（標題「撤回這次回價？」、說明「撤回不會刪除版本，之後仍可在截止前重新提交」）→ `fds_rfq_withdraw_by_token(token)`。伺服器要求可提交狀態且存在最新 submitted，把最新版本改 `withdrawn`、寫 `withdrawn_at`，邀請改 `withdrawn`，寫 `withdrawn` 事件；不刪版本。撤回後可重新提交（version 繼續遞增）。
- **截止後**：`can_submit=false`；欄位 disabled、不能提交或撤回；頁面仍顯示之前提交的內容與 decision（若已定標），未提交的行留空。

---

## 3. 流程

```
職員在 RFQ 詳情按「產生連結」
  → fds_rfq_issue_link → 連結 /rfq/invite/<token>
  → 職員自行傳給廠家（系統不寄信）

廠家開啟 /rfq/invite/:token
  → fds_rfq_open_by_token
       驗 token hash／未撤銷／未過期／修訂相符／RFQ 未取消
       失敗：token_invalid／revision_mismatch → 錯誤畫面（可重試）
  → 顯示標題、截止、自己的回價、items
  → 填每行單價或勾「不報價」；可填交期／有效期／MOQ／包裝／體積／替代／備註
  → 填寫人電郵
  → 提交（前端驗至少一行有效單價 + 電郵格式）
       伺服器再驗：deadline_passed／invalid_email／invalid_items／negative_price／empty_submission
       同一幂等鍵重試 → 回同一回執，不重複建版本
  → 成功：新版本 vN、回執碼 R-…、邀請狀態 submitted、寫 submitted 事件
  → 截止前可再提交新版本或撤回
       撤回：確認對話框 → withdraw → 版本標 withdrawn、邀請標 withdrawn、可再提交
  → 截止後：can_submit=false，只讀，顯示提示

舊修訂被職員「升修訂」
  → 舊 token 全部 revoked_at=now
  → 舊連結再開：token_invalid → 請向採購同事索取最新連結
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `fds_rfq_invitation_tokens` | token_hash（SHA-256，64 hex）、invitation_id、expires_at、revoked_at；由 `fds_rfq_issue_link` 寫入，明文只回一次 |
| `fds_rfq_token_context` | 內部函式：驗 token 並回 invitation_revision、factory_id／name、contact_email、rfq_no、title、currency、rfq_status、close_at、sealed_bid、revealed_at、rfq_revision |
| `fds_rfq_open_by_token` | 回傳目前 revision 的 items（含 `my` 與 `decision`）、最新 submission 摘要、`can_submit`、`server_now`；`decision` 由 active 定標與 no_award 計算（awarded／not_selected／not_awarded／pending） |
| `fds_rfq_submit_by_token` | 參數 p_token、p_items jsonb、p_submitter_email、p_idempotency_key；回 id、version、receipt_code、submitted_at、content_hash、duplicate |
| `fds_rfq_withdraw_by_token` | 回 version、status；只撤回最新 submitted 版本，不刪除歷史 |
| `fds_rfq_submissions`／`fds_rfq_submission_items` | 版本與行明細；明細含 unit_price、no_quote、lead_time_days、validity_days、moq、package_qty、volume、alternate_text、note；版本唯一 (invitation_id, version) |
| `fds_rfq_invitations` | 狀態 invited／submitted／withdrawn；token 對應邀請的 revision |
| `fds_rfq_items` | 廠家只讀：name、model、quantity、unit、specifications、dimensions、image_url；本頁不顯示任何採購參考價或成本 |
| `fds_rfq_accepts_submission` | 提交／撤回的共同判斷：狀態屬 open／review／awarded／not_awarded 且截止時間在未來 |
| `rfqErrorText` | `rfq.ts` 的錯誤碼中文映射（token_invalid、revision_mismatch、deadline_passed、negative_price、empty_submission、invalid_email、invalid_items 等） |
| Storage | 本頁**沒有**附件上傳或下載，不使用任何 bucket |

---

## 5. 已知限制 / 【未實現】

- 目前頁面**沒有附件上傳欄位**，也沒有讀取或顯示任何採購附件；`fds_rfq_*` 表中沒有 submission 附件欄位或 Storage 路徑，與「上傳附件」相關的流程尚未在這版頁面出現。
- 免登入，只靠 token；沒有額外電郵驗證或一次性使用限制。連結有效期由職員產生時決定（截止後再加 30 天），但提交／撤回仍受截止時間限制。
- 連結可重複使用至過期；同一邀請同一時間只保留最新一條有效 token（產生新連結會撤銷舊的）。
- 表單與電郵只暫存在目前瀏覽器的 localStorage；換裝置不會帶走，但已提交版本以伺服器為準並顯示在摘要卡。
- 提交內容以版本保存，撤回只改狀態不刪版本；前端不提供查看舊版本列表（只顯示最新版本）。
- 本頁 UI 為廠家友善版面，不含內部比價、成本、其他廠資料，也不回傳採購方備註以外的內部資料。
- 目前原始碼未見其他規劃中的新功能。

---

## 6. 相關 plans（可選）

- `docs/prd/FDS-Supplier-RFQ-DeepSeek開發交接-PRD.md`
- `docs/prd/FDS-Supplier-RFQ-交付狀態.md`
