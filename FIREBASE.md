# Firebase 免費共用排課設定

1. 在目前看得到完整資料的裝置，從排課網站匯出 JSON 備份。雲端已啟用時，可在原瀏覽器登入後按「匯出這台裝置的舊資料」。若原先透過下載的 HTML 開啟系統，請回到原檔匯出。備份請私下保管。
2. 在 Firebase Console 建立使用 **Spark** 方案的專案並註冊 Web 應用程式。建立 **Cloud Firestore Standard** 預設資料庫，選擇正式模式。在 Firestore 的 Rules 分頁貼上並發布 [firestore.rules](firestore.rules)。若沿用已有其他用途的專案，先合併規則，避免影響原有資料。
3. 在 Authentication 啟用 **Email/Password**，並建立你和教練各自的帳號。複製各自的 **User UID**。在 Firestore 建立 `schedulerMembers` 集合，以每個 UID 為文件 ID，新增布林欄位 `canEdit`。你的帳號設為 `true`，一般帳號設為 `false`。第一次使用時，在排課網站輸入電子郵件並按「首次設定／忘記密碼」，從收到的郵件設定自己的密碼。
4. 把 Web 應用程式的公開 Firebase 設定填入 [index.html](index.html) 的 `firebaseConfig` JSON，至少填入 `apiKey`、`authDomain`、`projectId` 和 `appId`。保持標準 JSON 格式。發佈到 GitHub Pages 後，用已授權的帳號登入。
5. 若共用資料尚未建立，請用有編輯權限的帳號透過「匯入備份」還原 JSON，接著用唯讀帳號確認能看到同一份一對一與團體排課。匯入會取代當前共用資料。

網站在前景時每 20 秒檢查資料及權限。有草稿時，資料更新會等到草稿關閉。若編輯權限被收回，網站會關閉編輯表單，已填寫但未儲存的內容會清除。「更新共用資料」可立即重讀。學生與教練名單存放在 `scheduler/shared`，每堂課則各自存成獨立文件，單份文件的 [1 MiB 限制](https://firebase.google.com/docs/firestore/quotas#collections_documents_and_fields)不再受全部課程累積影響。儲存結構與舊資料轉換見 [STORAGE.md](STORAGE.md)。有編輯權限的帳號可定期匯出 JSON 作為備份。

## 管理編輯權限

有 Firebase 專案管理權限的人可在 **Firebase Console → Firestore Database → Data → schedulerMembers → 帳號 UID** 管理權限。

- **授予編輯**。將布林欄位 `canEdit` 設為 `true`。帳號可新增、編輯、刪除排課及名單，也可匯入備份。
- **收回編輯**。將 `canEdit` 設為 `false` 或移除該欄位。帳號仍可查看共用資料。
- **移除共用成員**。刪除該 UID 的成員文件。此操作會撤銷透過成員身分取得的讀取權限。

升級既有網站時，先在既有成員文件上為自己及你已授權的人設定 `canEdit: true`，再發布新版 Firestore 規則及網站。只含 `member: true` 的既有成員文件會自動套用唯讀權限。新增一般帳號時，請同時在 Authentication 建立帳號，並在 `schedulerMembers` 建立該 UID 的文件。只有成員及專用備份帳號可讀取共用資料。

## GitHub 自動備份

1. 將 [backup-v2](backup-v2) 裡的 `backup.py` 和 `.github/workflows/daily-backup.yml` 放到專用 **私有** GitHub 儲存庫的預設分支。該儲存庫必須允許修改 Release 附件。
2. 在 Firebase Authentication 建立專用的 Email/Password 帳號。將其 UID 用作 `schedulerBackupReaders` 集合裡的文件 ID，加入 `member: true`，並發布更新後的 [Firestore 規則](firestore.rules)。這個帳號只需讀取 `scheduler/shared` 及其下的各堂課文件，不需要加入 `schedulerMembers`。備份程式會同時讀取名單與所有課程，並排除已刪除的課程。
3. 在備份儲存庫的 **Settings → Secrets and variables → Actions**，新增變數 `FIREBASE_API_KEY`（與網站 `firebaseConfig` 的 `apiKey` 相同），以及 Secrets `FIREBASE_BACKUP_EMAIL` 和 `FIREBASE_BACKUP_PASSWORD`。
4. 在 **Actions → Daily scheduler backup → Run workflow** 手動執行一次，確認成功後到 **Releases → 課序排課備份** 下載當天的 JSON。還原時，在排課網站選「匯入備份」，確認後會以該檔取代目前的共用資料。

排程每天台灣時間 04:00 觸發，GitHub Actions 尖峰時可能延後。每個台灣日期保留一個檔案。首次成功後有一份，第二個成功日期起保留最近兩份。新檔上傳確認後才清理較舊的檔案。若 Firestore 讀取或上傳失敗，現有的完整備份會保留。備份包含名單及排課資料，請維持儲存庫為私有。

詳見 [Firebase 網頁設定](https://firebase.google.com/docs/web/setup) 與 [Spark 方案說明](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)。
