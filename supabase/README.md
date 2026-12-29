# 共用排課資料庫設定

## 啟用前

先在原本看得到資料的裝置按「匯出備份」，保存 JSON 檔。啟用後，網站會讀取共用資料庫，原裝置的資料要透過備份匯入。備份包含姓名和聯絡資訊，請私下保存。

## 資料庫與帳號

1. 建立或選擇一個 Supabase 專案，在 SQL Editor 套用 [排課資料庫 migration](migrations/20261229000100_shared_scheduler.sql) 一次。
2. 在 Authentication 的 URL Configuration，將 Site URL 設為實際的 GitHub Pages 排課網址，包含專案路徑和結尾斜線。關閉公開註冊。
3. 在 Authentication → Users 為管理者與教練建立個別帳號。可手動建立已驗證的帳號並私下交付各自的初始密碼。若使用邀請信寄給外部教練，先在 Supabase 設好自訂 SMTP。
4. 只將應使用這份排課名單的帳號 UUID 加入下表。這些帳號都能讀寫共用資料。移除該 UUID 就會撤銷排課存取權。

```sql
insert into public.scheduler_members (user_id)
values ('管理者的帳號 UUID'), ('教練的帳號 UUID')
on conflict do nothing;
```

## 發佈及還原

1. 在 [index.html](../index.html) 填入 `scheduler-cloud-url` 和 `scheduler-cloud-key`，分別使用 Project URL 和以 `sb_publishable_` 開頭的公開金鑰。所有伺服器密鑰都應保留在 Supabase。兩欄都留空時會沿用本機儲存。
2. 發佈 GitHub Pages 後，用已取得權限的帳號登入。在「匯入備份」選擇第一步的 JSON 檔，確認還原到共用資料庫。匯入會取代整份共用資料，請在開始協作前操作。
3. 用另一個授權帳號確認兩邊看到同一份名單、一對一排課及團體課。頁面會在前景且沒有編輯草稿時每 20 秒檢查更新。也可按「更新共用資料」立即重讀。

Supabase 文件可參考 [帳號管理](https://supabase.com/docs/guides/auth/users)、[自訂郵件傳送](https://supabase.com/docs/guides/auth/auth-smtp) 和 [公開金鑰](https://supabase.com/docs/guides/getting-started/api-keys)。
