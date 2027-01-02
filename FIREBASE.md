# Firebase 免費共用排課設定

1. 在目前看得到完整資料的裝置，從排課網站匯出 JSON 備份。雲端已啟用時，可在原瀏覽器登入後按「匯出這台裝置的舊資料」。若原先透過下載的 HTML 開啟系統，請回到原檔匯出。備份請私下保管。
2. 在 Firebase Console 建立使用 **Spark** 方案的專案並註冊 Web 應用程式。建立 **Cloud Firestore Standard** 預設資料庫，選擇正式模式。在 Firestore 的 Rules 分頁貼上並發布 [firestore.rules](firestore.rules)。若沿用已有其他用途的專案，先合併規則，避免影響原有資料。
3. 在 Authentication 啟用 **Email/Password**，並建立你和教練各自的帳號。不要開放外人自行註冊。第一次使用時，在排課網站輸入電子郵件並按「首次設定／忘記密碼」，從收到的郵件設定自己的密碼。新帳號第一次登入後，網站會請對方確認電子郵件，並自動建立名稱為訪客的 `schedulerMembers` 文件。訪客看不到排課資料。你的管理員帳號仍需事先在 Firestore 設為 `admin: true`。
4. 把 Web 應用程式的公開 Firebase 設定填入 [index.html](index.html) 的 `firebaseConfig` JSON，至少填入 `apiKey`、`authDomain`、`projectId` 和 `appId`。保持標準 JSON 格式。發佈到 GitHub Pages 後，用已授權的帳號登入。
5. 若共用資料尚未建立，請用管理員或可編輯帳號透過「匯入備份」還原 JSON。唯讀帳號預設只能看到名稱相符的教練課程；若要讓對方看到全部課程，請在「後台 → 權限」改成「唯讀 · 看全部」。匯入會取代當前共用資料。

網站在前景時每 20 秒檢查資料及權限。有草稿時，資料更新會等到草稿關閉。若編輯權限被收回，網站會關閉編輯表單，已填寫但未儲存的內容會清除。「更新共用資料」可立即重讀。學生與教練名單存放在 `scheduler/shared`，每堂課則各自存成獨立文件，單份文件的 [1 MiB 限制](https://firebase.google.com/docs/firestore/quotas#collections_documents_and_fields)不再受全部課程累積影響。儲存結構與舊資料轉換見 [STORAGE.md](STORAGE.md)。有編輯權限的帳號可定期匯出 JSON 作為備份。

## 管理編輯權限

有 Firebase 專案管理權限的人可在 **Firebase Console → Firestore Database → Data → schedulerMembers → 帳號 UID** 管理權限。

權限分成四種模式，每位成員只會是其中一種：

- **管理員**。最高權限。設定 `admin: true`，並同時具備編輯與查看全部課程。可新增、修改、刪除排課及名單，也可進入後台查看操作紀錄、管理權限。
- **可編輯**。設定 `canEdit: true`，且不要設 `admin`。可新增、修改、刪除排課及名單，並可看全部課程，但不能進入後台。
- **唯讀 · 看全部**。`canEdit` 與 `admin` 皆為否，並將 `viewAll` 設為 `true`。不能改資料，但可查看全部課程。
- **唯讀 · 只看自己**。預設模式。`canEdit`、`admin`、`viewAll` 皆為否或未設定。只能查看成員「名稱」與課程教練名稱相同的課。
- **訪客**。最低權限。名稱為 `訪客` 時，即使其他權限欄位被設成可編輯或管理員，也不能查看名單、課程或功能建議。只有訪客可以重複使用同一個名稱。

- **移除共用成員**。刪除該 UID 的成員文件。此操作會撤銷透過成員身分取得的讀取權限。
- **後台（操作紀錄、權限與功能建議）**。只有管理員會在上方工具列看到「後台」按鈕，點擊後可進入「操作紀錄」、「權限」或「功能建議」。發布最新 [firestore.rules](firestore.rules) 後，管理員也可直接在網頁的「後台 → 權限」查看成員清單、從教練名單選擇名稱、帶入電子郵件、選擇四種模式之一，或新增與移除成員。已被其他成員使用的教練名稱不會再出現，只有訪客可以重複選擇。新帳號第一次登入並確認與登入相同的電子郵件後，會先以訪客加入。管理員再指定尚未被使用的教練名稱後，對方才能看到相符的課程。一般成員不要設定 `admin`。
- **功能建議**。已登入的共用成員可送出建議，並查看所有公開留言。管理員送出的建議只有管理員看得到，其他成員看不到。管理員可查看全部建議，包括私人留言，也可勾選後刪除或全部刪除建議，並用 Gemini 3.5 Flash-Lite 產生摘要。一般成員不能刪除建議。上線前請發布最新 [firestore.rules](firestore.rules)。

升級既有網站時，先確認自己的成員文件為 `admin: true`，再發布新版 Firestore 規則及網站。只含 `member: true` 的既有成員文件會自動套用唯讀 · 只看自己。若既有唯讀成員需要看全部課程，請改成「唯讀 · 看全部」。新增一般帳號時，在 Authentication 建立帳號即可；對方第一次登入並確認電子郵件後會先以訪客加入。只有成員及專用備份帳號可讀取共用資料。請勿開放外人自行註冊。

## GitHub 自動備份

1. 將 [backup-v2](backup-v2) 裡的 `backup.py` 和 `.github/workflows/daily-backup.yml` 放到專用 **私有** GitHub 儲存庫的預設分支。該儲存庫必須允許修改 Release 附件。
2. 在 Firebase Authentication 建立專用的 Email/Password 帳號。將其 UID 用作 `schedulerBackupReaders` 集合裡的文件 ID，加入 `member: true`，並發布更新後的 [Firestore 規則](firestore.rules)。這個帳號可讀取名單、所有課程及操作紀錄，並只能刪除已到期的操作紀錄，不需要加入 `schedulerMembers`。備份會排除已刪除的課程。
3. 在備份儲存庫的 **Settings → Secrets and variables → Actions**，新增變數 `FIREBASE_API_KEY`（與網站 `firebaseConfig` 的 `apiKey` 相同），以及 Secrets `FIREBASE_BACKUP_EMAIL` 和 `FIREBASE_BACKUP_PASSWORD`。
4. 在 **Actions → Daily scheduler backup → Run workflow** 手動執行一次，確認成功後到 **Releases → 課序排課備份** 下載當天的 JSON。還原時，在排課網站選「匯入備份」，確認後會以該檔取代目前的共用資料。

排程每天台灣時間 03:17 觸發，GitHub Actions 尖峰時可能延後。每個台灣日期保留一個檔案。首次成功後有一份，第二個成功日期起保留最近兩份。新檔上傳確認後才清理較舊的檔案。若 Firestore 讀取或上傳失敗，現有的完整備份會保留。備份包含名單及排課資料，請維持儲存庫為私有。

詳見 [Firebase 網頁設定](https://firebase.google.com/docs/web/setup) 與 [Spark 方案說明](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)。

## 操作紀錄上線

1. 先發布本專案最新 `firestore.rules`，再更新網站並重新整理各編輯裝置。規則未發布時，包含操作紀錄的存檔會被拒絕，保留原資料與輸入。
2. 為需要查看紀錄的管理員設定 `schedulerMembers/{UID}.admin: true`。
3. 將最新 `backup-v2/backup.py` 複製到原本的私有備份儲存庫，手動執行一次，確認新 JSON 同時含 `students`、`coaches`、`schedules`、`auditLogs`。本網站的 GitHub Pages 發布不會更新另一個備份儲存庫，也不會發布 Firebase 規則。

每次成功儲存會記錄登入者 UID、電子郵件、伺服器時間、修訂號，以及學生、教練（含時薪）、課程的新增／修改／刪除與欄位前後值。沒有資料異動不另寫紀錄。一般儲存與大量還原都在發布資料的同一交易寫入紀錄；失敗不發布本次變更。相同系列且內容相同的新增／刪除會合併並顯示日期範圍；不同修改內容分開列出。大量變更會分段保存，每段最多 40 個項目，單一欄位超過 2,000 字會明確標示截短。

紀錄頁按需讀取，每次最多 50 筆，不做即時監聽；可指定日期，再依帳號、動作、對象在讀取結果中篩選。找不到時可按「載入更多」。日期採使用者裝置當地時區顯示與篩選。

紀錄存於獨立的 `auditLogs` 集合，設定約兩年（730 天）到期。每日備份會分頁讀取目前全部紀錄；確認新備份上傳成功後，專用備份帳號才刪除已到期且包含在該備份的紀錄。未更新或未執行備份腳本時，紀錄會繼續保留。這個流程不需要 Cloud Functions 或 Firestore TTL；每日備份會增加與現存紀錄筆數相同的文件讀取量，過期清理每筆增加一次刪除。可在 Firebase 用量頁觀察實際讀取與儲存量。

一般成員與編輯者不能讀取操作紀錄，管理員與備份帳號可以讀取；任何網頁帳號都不能修改或刪除紀錄。備份帳號僅能刪除到期資料。紀錄由前端產生，無法保證攔下繞過網頁的寫入；直接在 Firebase Console 進行的資料修改、建立帳號、權限異動，以及上線前的歷史操作不在記錄範圍。

匯入 JSON 僅還原名單與課程，會記錄這次還原的變更；JSON 中的 `auditLogs` 供私下查閱與封存，不會重新寫入或覆蓋雲端歷史紀錄。備份含個資，請繼續維持私有儲存庫。
