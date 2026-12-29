# Firebase 免費共用排課設定

1. 在目前看得到完整資料的裝置，從排課網站匯出 JSON 備份。雲端已啟用時，可在原瀏覽器登入後按「匯出這台裝置的舊資料」。若原先透過下載的 HTML 開啟系統，請回到原檔匯出。備份請私下保管。
2. 在 Firebase Console 建立使用 **Spark** 方案的專案並註冊 Web 應用程式。建立 **Cloud Firestore Standard** 預設資料庫，選擇正式模式。在 Firestore 的 Rules 分頁貼上並發布 [firestore.rules](firestore.rules)。若沿用已有其他用途的專案，先合併規則，避免影響原有資料。
3. 在 Authentication 啟用 **Email/Password**，並建立你和教練各自的帳號。複製各自的 **User UID**。在 Firestore 建立 `schedulerMembers` 集合，以每個 UID 為文件 ID，加入任意欄位，例如布林值 `member: true`。規則以該文件是否存在決定存取權。刪除該文件即可撤銷權限。第一次使用時，在排課網站輸入電子郵件並按「首次設定／忘記密碼」，從收到的郵件設定自己的密碼。
4. 把 Web 應用程式的公開 Firebase 設定填入 [index.html](index.html) 的 `firebaseConfig` JSON，至少填入 `apiKey`、`authDomain`、`projectId` 和 `appId`。保持標準 JSON 格式。發佈到 GitHub Pages 後，用已授權的帳號登入。
5. 首次登入時，工作台會顯示空白名單。由一人透過「匯入備份」還原 JSON，接著用另一個帳號確認能看到同一份一對一與團體排課。匯入會取代當前共用資料。

網站在前景且沒有草稿時，每 20 秒檢查更新。「更新共用資料」可立即重讀。共用資料目前儲存在一份 Firestore 文件，受 [每份文件 1 MiB 的限制](https://firebase.google.com/docs/firestore/quotas#collections_documents_and_fields)。可定期匯出 JSON 作為備份。

詳見 [Firebase 網頁設定](https://firebase.google.com/docs/web/setup) 與 [Spark 方案說明](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)。
