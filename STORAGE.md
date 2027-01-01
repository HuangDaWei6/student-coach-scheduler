# 每堂課獨立儲存

`scheduler/shared` 在新版只保存 `schemaVersion: 2`、共用修訂編號、目前啟用的 `generation`、學生及教練名單。每堂課保存於 `scheduler/shared/generations/{generation}/schedules/{encodedId}`，文件內容為 `{revision, deleted, record}`。課程原有 `id`、`seriesId`、學生、教練、日期、時數、班別、備註等欄位不變。月份只用於顯示與查詢，不是儲存邊界。

## 首次轉換

1. 先從網站更新並匯出最新 JSON，私下保留。
2. 發布本專案 `firestore.rules`。既有成員及備份帳號權限不變；新版規則也支援轉換前的舊資料。
3. 發布新版網站後，關閉其他舊版編輯頁面，重新載入。有編輯權限的帳號可按「升級課程儲存」，不必修改任何課程；若未先按，第一次儲存時也會自動轉換。只有查看資料不會觸發寫入。
4. 轉換先分批複製課程，再重新讀取每筆資料、核對編號與所有欄位。核對通過且來源版本未變，才在同一交易中建立不可覆寫的 `scheduler/legacy` 原始完整快照、標記新 generation 完成、切換共用資料。
5. 轉換後才儲存本次編輯。若第一步儲存權限未開通、網路中斷、來源被其他人修改，均不切換未完成的資料；原始資料或已核對的新版資料仍保留，輸入仍可重試。

舊版網站在轉換後無法把整份舊資料寫回覆蓋新版。遇到無法讀取，先重新載入最新網頁。

## 編輯、同步與還原

- 平常只寫入實際改變的課程。交易會比較這些課程與表單的原始資料；不同課程的並行修改可合併，同筆衝突則保留輸入並要求確認。
- 小型整批修改會在單一交易中一起寫入。超過 350 筆的修改、以及整份 JSON 還原，會建立新 generation，完整核對後才切換；並行修改造成版本不同時，不會強制覆寫。
- 學生及教練仍各自存放在共用文件的名單欄位，修改同一份名單時仍需衝突檢查。共用 revision 是同步通知與一致性檢查用途，並不直接拒絕不同課程的並行編輯。
- 前景每 20 秒檢查權限與修訂；沒有異動時不讀取課程集合，有異動只查詢 revision 較新的文件。初次開啟、重新登入或切換 generation 時才讀取全部課程，保留現有全年統計、AI 查詢及匯出功能。
- 刪除以只保留課程 ID 的 tombstone 記錄，讓離線一段時間的用戶也能同步刪除事件。JSON 匯出不包含 tombstone。
- 舊 generation、失敗轉換的暫存及原始快照不會自動刪除，避免資料遺失。它們仍占儲存空間；將來可在完成備份與保留政策後另行清理。
- JSON 與含資料 HTML 的格式不變；本機離線模式不載入新的雲端模組。需要回復舊資料時，先匯出現在資料，再使用網站「匯入備份」，會以新 generation 還原，無需刪除現有資料或回退程式。

## 每日備份

原本只讀取 `scheduler/shared.records` 的備份腳本無法讀取新格式。請將 `backup-v2/backup.py` 複製至既有私有備份儲存庫的 `backup.py`，沿用原 workflow 與 secrets；資料未轉換前也能執行。此版本支援分頁讀取獨立課程、忽略 tombstone、重讀版本確認備份一致性，且保持原 JSON 格式及最近兩個成功日期的 Release 附件輪替。

若尚未建立自動備份，可使用 `backup-v2/.github/workflows/daily-backup.yml`。請維持備份儲存庫為私有；不要將個人資料 JSON 提交至本網站的公開儲存庫。未知格式、讀取失敗或資料在備份期間持續變更時，腳本會停止，不上傳不完整備份。

## 驗證

- `tests/scheduler.html`：16 項介面回歸測試，包含原有功能及新版儲存結果的合併與還原。
- `tests/cloud-store.html`：實際儲存 adapter 的轉換、中斷、並行修改、跨月、增量刪除、大量還原測試，使用記憶體 SDK 模擬，不連線正式 Firebase。
- `tests/firestore-emulator.mjs`：僅允許 `127.0.0.1:8085` 與 `demo-scheduler`，使用模擬身分在真實 Firestore emulator 檢查權限及跨文件交易。啟動載入 `firestore.rules` 的 emulator 後以 Node 執行；Windows Java 請指定 `-Duser.language=en`，避免錯誤訊息的語系資源問題。
- `python -B -m unittest discover -s tests -p test_backup_v2.py -v`：備份的舊格式、新格式分頁、刪除、版本變更重試與損壞資料保護。
