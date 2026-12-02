# FDS 登入 Session 與 IP 規則

參考 FCCD 規則：

- **最多 3 個不同公網 IP 同時登入**：一般帳號可同時在 3 個不同公網 IP 保持有效 session。同一個公網 IP 下的多部裝置共用 1 個名額。第 4 個 IP 登入時，會替換最久未活動 IP 上的所有 session。同一裝置在 Wi-Fi 與流動數據之間切換時，以最新公網 IP 計入名額。
- **灰名單電郵（不限 IP 數）**：`public.fds_login_email_graylist` 內的帳號不限同時登入 IP 數，比對已驗證的 Supabase Auth `auth.users.email`（不分大小寫）。
- **受信任 IP 段（豁免 14 日強制過期）**：所有帳號的 session 預設在登入滿 14 日（336 小時）後過期；當請求來自 `public.fds_login_trusted_networks` 設定的公網 IP 段（CIDR）時，所有帳號都豁免 14 日過期限制。離開受信任 IP 段後，若該 session 已滿 14 日，下次檢查時即會過期。
- **來源 IP 驗證**：Edge Function（`fds-session-guard`、`pms-sso`）僅採信 Supabase Gateway 提供的 `cf-connecting-ip`，不接受客戶端可偽造的 `x-forwarded-for` / `x-real-ip`。

## 管理名單（Supabase SQL Editor）

在正式庫（`riaubhtruisbwdlwjzur`）的 Supabase SQL Editor 執行 SQL。單一 IPv4 請用 `/32`，單一 IPv6 請用 `/128`：

```sql
-- 加入不限 IP 數的灰名單電郵
INSERT INTO public.fds_login_email_graylist (email)
VALUES (lower(btrim('shared-account@example.com')))
ON CONFLICT DO NOTHING;

-- 加入受信任公網 IP 段（豁免 14 日過期）
INSERT INTO public.fds_login_trusted_networks (network)
VALUES ('203.0.113.32/28')
ON CONFLICT DO NOTHING;
```

刪除對應列即可移除例外；各環境設定互相獨立。
