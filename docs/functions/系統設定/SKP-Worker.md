# SKP Worker

> 本文檔以當前系統實現為準。標註 **【未實現】** 的條目為業務規劃，程式尚未開發。

| 項目 | 內容 |
| --- | --- |
| 路由 | `/fds/settings/skp-workers`、`/fds/settings/skp-workers/authorize` |
| 一級選單 | 系統設定 → SKP Worker（可見角色 admin、pm、designer） |
| 主要檔案 | `src/components/dashboard/SkpWorkersView.tsx`、`src/lib/skpDevices.ts`、`src/components/dashboard/navConfig.ts`、`src/hooks/use-platform-role.ts`、`supabase/functions/skp-worker-agent/index.ts`、`supabase/migrations/20261028103000_fds_skp_device_auth.sql`、`supabase/migrations/20261028170000_fds_skp_authorize_pm_designer.sql`、`supabase/migrations/20261102101500_fds_skp_pending_pairings.sql` |

---

## 1. 角色與權限

- **可見角色**：`NAV_CONFIG` 的 `fds2-admin-skp-workers` 以 `visibleTo: SKP_WORKER_ROLES` 限制，`SKP_WORKER_ROLES = ['admin','pm','designer']`；`canManageSkpWorkers(role)` 以 `profileRole` 小寫比對。此項**不在** `ADMIN_ONLY_VIEWS`，所以其他角色（uploader、client、supplier）不會被守衛改導到 Shopify 分類頁，而是留在原 view。
- **前端可見性**：`SkpWorkersView` 用 `usePlatformRole().profileRole` 算 `canAuthorize`。`canAuthorize=false` 時不載入亦不顯示「待審核申請」與「已加入的電腦」，沒有 `?code=` 時只顯示「請由管理員、PM 或設計師授權」。`?code=` 區塊對所有登入者都顯示配對資料（`pairing_lookup` 任何 authenticated 可呼叫），但只有 `canAuthorize` 且 `pairing.canAuthorize` 且狀態 `pending` 才出現「授權這台電腦／拒絕」；否則顯示「請由管理員、PM 或設計師授權」。
- **後端授權（真正的邊界）**：
  - `fds_skp_device_pairing_lookup(p_code)`：需 `auth.uid()`；限速「lookup:uid 每 10 分鐘 30 次」；回傳 `can_authorize`＝`bwf_has_role(['admin','pm','designer'])`。
  - `fds_skp_device_pairing_decide`、`fds_skp_devices_admin_list`、`fds_skp_device_admin_revoke`、`fds_skp_device_admin_reapprove`、`fds_skp_device_pairings_list`：均先 `bwf_assert_role(array['admin','pm','designer'])`。
  - 裝置端 RPC（pair_start／poll、refresh、ready、claim、heartbeat、upload、complete、fail、publish 等）只 grant 給 `service_role`；`fds_skp_devices`、`fds_skp_device_pairings`、`fds_skp_job_leases`、`fds_skp_device_audit`、`fds_skp_auth_limits` 對 public／anon／authenticated 全部撤權，只能經 RPC 或 edge 存取。
  - Worker 一律經 edge `supabase-functions-skp-worker-agent`（Worker fallback 含 `skp-worker-agent`），由 edge 以 service role 呼叫受限 RPC，只允許 `generate_skp` 與 `preview_skp`。
- **路徑**：`/fds/settings/skp-workers/authorize` 由 `appViewFromPath` 特例回同一個 `fds2-admin-skp-workers` view（避免被 `/fds/settings` 前綴預設頁吃掉）；`AppShell` URL 同步時對 `skp-workers` 會保留 `?code=` query。

---

## 2. 功能說明（現狀）

- **標題與說明**：管理協助生成 SKP 模型的電腦；提醒先核對電腦名稱及配對碼，再授權信任的公司電腦存取相關產品資料及模型。
- **配對碼區塊（`?code=`）**：安裝程式開啟的授權頁；`lookupSkpPairing(code)` 顯示環境（正式環境／測試環境）、配對碼（XXXX-XXXX）、電腦名稱、申請時間、有效期、狀態、可執行任務（生成 SKP、SKP 預覽）。待批時顯示「授權這台電腦」「拒絕」；其他狀態（已拒絕／已過期／已取消／已完成配對）只顯示狀態文字與「若安裝程式仍在等待，請在安裝程式重新開始配對」。
- **待審核申請**（限可授權角色）：列出 `status='pending'` 且 `expires_at > now()` 的配對；每張卡顯示電腦名稱、環境、配對碼、申請時間、有效期，按「授權這台電腦」或「拒絕」。頁面每 15 秒自動重讀裝置與待審列表，另有「重新整理」。
- **已加入的電腦**（限可授權角色）：每台顯示電腦名稱、環境、狀態（已授權 active／已暫停 suspended／已撤銷 revoked／已到期 expired 等）、版本（與 `CURRENT_SKP_WORKER_VERSION`＝`device-auth-3+codex-4-blender-native` 不同時提示「需更新（重新執行最新安裝程式）」）、授權者電郵、批准時間、授權有效期、最後連線時間、模型生成（`ready` 且 active 且 90 秒內有 heartbeat 才「就緒」，否則「未就緒或離線」）、目前任務（`generate_skp`→生成模型、`preview_skp`→製作預覽、其他 job_type→處理中、無→暫無任務）。
- **撤銷**：狀態不是 revoked 的裝置可「撤銷」，先跳 `confirm()`（destructive，「這台電腦將無法繼續處理模型生成任務。再次使用前需要重新授權。」）。成功 RPC 會把裝置設 `revoked`、清 access／pending cipher、`ready=false`，把 `fds_skp_workers` 該 `device_id` 標 `ready=false` 並記審計；同步阻擋後續 API。
- **重新批准**：狀態為 `suspended`（例如批准人已非 admin／PM／設計師）的裝置顯示「重新批准」，呼叫 `fds_skp_device_admin_reapprove`；RPC 要求呼叫者不是原本批准人（`different_admin_required`），成功改 `active`、把批准人改成目前呼叫者。
- **批准與拒絕**：RPC `fds_skp_device_pairing_decide`：配對過期回 `expired`、非 pending 回 `already_decided`、同意寫 `approved` 及批准人／電郵／時間、拒絕寫 `rejected`；限速每用戶每 10 分鐘 30 次；都寫 `fds_skp_device_audit`。
- **配對生命週期**：安裝程式建立配對（10 分鐘有效，公開碼 8 位、回傳顯示 `XXXX-XXXX`）→ 管理員／PM／設計師批准 → 安裝程式 poll 領取憑證，裝置表 upsert（重新配對會遞增 `credential_version`、狀態回 active、清 revoked）→ 配對狀態 `claimed` 並加密保存交付憑證到 `delivery_cipher`（10 分鐘內可重領）→ `ack` 後清交付內容。憑證：access token 15 分鐘、refresh 30 天、刷新時輪換並以 pending 機制支援回應遺失恢復；偵測 refresh 重放即 `revoked`（`refresh_replay`）。
- **90 秒心跳**：Worker 經 edge `ready` 動作呼叫 `fds_skp_device_ready`，更新裝置 `ready`、`checks`、`worker_version`、`last_heartbeat_at`，並 upsert `fds_skp_workers`（`checked_at=now()`）。「可用 Worker」判定（`fds_skp_worker_available`／preflight）要求 `ready`、`checked_at` 在 90 秒內，且裝置為 active、未到期、批准人仍有授權角色；**已撤銷裝置即使 90 秒內有心跳也不算可用**（active 條件不成立，且撤銷時已把 worker 標 `ready=false`）。舊的 service role Worker（`device_id` 為 null）仍可心跳並計為可用。
- **批准人角色變更**：每次裝置授權檢查（`fds_skp_touch_device_auth`）確認批准人仍有 active 的 admin／pm／designer profile；否決則把裝置標 `suspended`（`revoke_reason='approver_role_removed'`）、`ready=false`、記審計。
- **Codex 建模模式**：`fds_runtime_flags.skp_codex_entry` 開啟時，產品頁走產品 SKP 流程產生 `generate_skp` 並帶 `payload.mode='codex_v1'`；只有回報對應能力的裝置經 `fds_skp_device_claim` 領取，通用 `fds_processing_jobs_claim` 不派 codex 任務。階段經 heartbeat 的 `stage` → `fds_skp_device_job_stage`；多產物先 `artifact-upload`（prepare 短效路徑），再 `publish`（`fds_skp_device_publish`，按 manifest hash 冪等，一次登記 SKP／FBX／GLB，`bundle_storage_path` 為貼圖 ZIP）。模型檔在私有 bucket `product-models`；Worker 只上傳到由伺服器產生、與 lease 綁定的路徑。

---

## 3. 流程

```
安裝程式：pair（edge skp-worker-agent，action=pair）→ 建立配對（10 分鐘）→ 開啟瀏覽器 /fds/settings/skp-workers?code=XXXX-XXXX
  → 未登入先登入；頁面 lookup 配對
       → 查無／過期／限速：顯示錯誤（找不到／配對已過期／操作太頻繁）
  → 非 admin/PM/designer 或 canAuthorize=false：只顯示配對資料與「請由管理員、PM 或設計師授權」
  → 可授權者按「授權這台電腦」→ RPC pairing_decide
       → 成功：toast 已授權、重讀配對與列表；失敗：toast 對應錯誤（已處理過／配對已過期等）
  → 安裝程式 poll → approved 時簽發憑證（device 表 upsert active）→ poll 取得 access/refresh；ack 清交付
  → Worker 以憑證經 edge 呼叫 ready（90 秒心跳）／claim／heartbeat／upload／complete（或 publish）
       → 裝置撤銷／過期／暫停／批准人失格：edge 回 401（revoked／expired／suspended／unauthorized），停止任務
  → 列表頁：自動每 15 秒重讀；撤銷需 confirm；suspended 可重新批准（另一位同仁）
```

---

## 4. 關鍵欄位與資料依賴

| 欄位／表 | 說明 |
| --- | --- |
| `fds_skp_device_pairings` | `public_code`（唯一，8 位）、`device_proof_hash`、`installation_id`、`computer_name`、`environment`（production／branch）、`project_ref`、`status`（pending／approved／rejected／claimed／expired／cancelled）、`created_at`、`expires_at`、`approved_by`、`approved_email`、`approved_at`、`delivery_cipher`、`poll_not_before` 等 |
| `fds_skp_devices` | `installation_id`（唯一）、`computer_name`、`environment`、`status`（active／suspended／revoked／expired）、`approved_by`／`approved_email`／`approved_at`、`expires_at`、`revoked_at`／`revoke_reason`、`credential_version`、`refresh_hash`／`refresh_expires_at`、`access_hash`／`access_expires_at`、`last_heartbeat_at`、`ready`、`checks`、`worker_version`、`current_job_id`、`current_lease_id` |
| `fds_skp_workers` | `worker_id`、`ready`、`checks`、`checked_at`、`device_id`（舊 service role Worker 可為 null） |
| `fds_skp_job_leases` | 任務租約：`job_id`（→ `processing_jobs`）、`device_id`、`attempt`、`status`、`expires_at`（10 分鐘）、上傳路徑／大小／hash 等 |
| `fds_skp_device_audit` | 審計：`action`（pair_create／approve／reject／credential_issue／refresh／revoke／reapprove／suspend／job_claim／job_complete…）、`result`、`actor_user_id`、`device_id`、`pairing_id`、`job_id`、`detail` |
| `fds_skp_auth_limits` | 限速桶：建立配對、查碼、批准、輪詢、refresh、ready 等 |
| 環境綁定 | production 只接受 project_ref `riaubhtruisbwdlwjzur`；branch 只接受 `omxizeukbcqzsnjsuwod`，否則 `environment_mismatch` |
| RPC 群 | `fds_skp_device_pairing_lookup`／`_decide`、`fds_skp_device_pairings_list`、`fds_skp_devices_admin_list`、`fds_skp_device_admin_revoke`／`_reapprove`、`fds_skp_device_pair_start`／`_poll`／`_cancel`／`_ack`、`fds_skp_device_refresh`／`_ack`、`fds_skp_device_disconnect`／`_status`／`_ready`／`_claim`／`_job_touch`／`_input`／`_prepare_upload`／`_complete`／`_job_fail`、`fds_skp_device_pairings_list` |
| Edge `supabase-functions-skp-worker-agent` | 受限代理：pair／poll／cancel／ack／refresh／refresh-ack／disconnect／status／ready／claim／heartbeat／input／upload／complete／fail／artifact-upload／artifact-download／publish；只轉發上述 RPC，不在白名單的 action 拒絕 |
| Storage | 私有 bucket `product-models`；簽名下載／上傳 URL 有效期 300 秒；上傳檔案上限 100MB |
| 版本常數 | `CURRENT_SKP_WORKER_VERSION`（`src/lib/skpDevices.ts`）＝`device-auth-3+codex-4-blender-native` |

---

## 5. 已知限制 / 【未實現】

- PM／設計師可看到並撤銷**全部**裝置（`fds_skp_devices_admin_list` 不按批准人篩選），也可批准任何待審配對；「重新批准」只擋同一批准人，不限制須為 admin。
- 頁面把 `checks` 載入但沒有在 UI 顯示各項依賴明細；未就緒時只顯示「未就緒或離線」。
- 沒有分頁、沒有搜尋、沒有審計紀錄查看入口、沒有裝置 ID 顯示。
- `fds_skp_preflight()` 無參數版本仍以 `fds_skp_user_is_admin`（只 admin）判斷批准人，被 `20261028170000` 只覆寫了帶 `p_details` 版本與 `worker_available` 等；舊版 preflight 若被呼叫，PM／設計師批准的裝置可能不算可用（以後續 migration 覆寫為準）。
- 舊 service role Worker（`device_id` 為 null）繞過裝置憑證與撤銷，仍可心跳並被視為可用；CLAUDE.md 說明此為過渡相容。
- 配對碼可被任何已登入使用者查詢（受限速）；真正的批准／撤銷／列表仍受後端角色斷言。
- 【未實現】PRD 建議的「個人專屬任務池／跨組織派工／跨環境代理」與「MAX 匯出」未在程式出現（見下方 PRD）。

---

## 6. 相關 plans（可選）

- `docs/prd/SKP-Worker-瀏覽器授權-PRD.md`
- `docs/prd/FDS-本機Codex-SketchUp自動建模-PRD.md`
- `docs/prd/尺寸驅動傢俬建模-PRD.md`
