# AI助理設定指南（Cloudflare Workers 安全代理）

本系統採用 **Cloudflare Workers 代理 + 前端本地工具查詢**，網站目前預設為 GPT-6 Luna，也支援 Gemini 和 Cloudflare Workers AI 的 gpt-oss-20b：
- **API Key 安全**：模型供應商的 API Key 僅存在 Cloudflare Workers 後端環境變數，不會暴露在公開的 `index.html`。
- **權限同步**：每次 AI 提問都會驗證使用者的 Firebase 登入 Token，並確認該帳號存在於 Firestore 的 `schedulerMembers` 集合。
- **低 Token 消耗**：前端 JavaScript 內建查詢工具（統計摘要、課表篩選、教練空檔計算、久未排課學生），只回傳必要數據給模型整理，且自動過濾學生聯絡方式（`contact`）。

---

## 快速部署步驟（免安裝工具，網頁 3 分鐘完成）

### 1. 取得 API Key
- GPT-6 Luna：在 [OpenAI API 平台](https://platform.openai.com/api-keys) 建立金鑰，並確認 API 專案已啟用付費與模型權限；ChatGPT 訂閱不含 API 額度。
- 若要保留 Gemini：保留現有 Gemini 金鑰，或到 [Google AI Studio](https://aistudio.google.com/apikey) 建立金鑰。
- gpt-oss-20b：走 Cloudflare 帳號的 Workers AI 綁定，不需要 OpenAI 或 Gemini 金鑰。

### 2. 建立 Cloudflare Worker
1. 登入 [Cloudflare Dashboard](https://dash.cloudflare.com/)（免費方案即可，每日 10 萬次請求）。
2. 左側選單選擇 **Compute (Workers) → Workers & Pages → Create → Create Worker**。
3. 名稱填入 `scheduler-ai-proxy`，點 **Deploy**，接著點 **Edit code**。
4. 將本專案 [ai-proxy/worker.js](ai-proxy/worker.js) 的全部內容貼上覆蓋，點右上角 **Deploy**。

### 3. 設定環境變數（Secrets & Variables）
在該 Worker 頁面切換到 **Settings → Variables and Secrets → Add**，新增以下項目：

| 名稱 | 類型 | 填入值 |
| :--- | :--- | :--- |
| `OPENAI_API_KEY` | **Secret** | 使用 GPT-6 Luna 時必填 |
| `GEMINI_API_KEY` | **Secret** | 使用 Gemini 時必填 |
| `FIREBASE_API_KEY` | **Secret**（或 Text） | 與 `index.html` 中 `firebaseConfig.apiKey` 相同的值 |
| `FIREBASE_PROJECT_ID` | **Text** | `class-scheduling-dashboard`（與 `firebaseConfig.projectId` 相同） |
| `AI_MODEL` | **Text** | `gpt-6-luna`（Worker 預設，網站的 `aiConfig.model` 優先） |
| `GEMINI_MODEL` | **Text**（選填） | 未設定 `AI_MODEL` 時的 Gemini 預設值：`gemini-3.5-flash-lite` |
| `ALLOWED_ORIGIN` | **Text**（建議） | 你的 GitHub Pages 網域，例如 `https://你的帳號.github.io`（未設則預設允許所有來源） |

設定完成後點 **Deploy** 套用。

### 接上 Cloudflare Workers AI（gpt-oss-20b）
1. 在 `scheduler-ai-proxy` 的 **Bindings** 新增 **Workers AI** 綁定，變數名稱填 `AI`。若用 Wrangler 部署，[ai-proxy/wrangler.toml](ai-proxy/wrangler.toml) 已包含這項設定。
2. 儲存綁定並部署新版 [ai-proxy/worker.js](ai-proxy/worker.js)，保留現有 Secret 和環境變數。
3. 確認 Worker 的 `/health` 顯示 `providers.workersAi: true`，再到網站「代理設定」選擇 gpt-oss-20b 並儲存。請實際試問「列出下週待確認的課」，檢查排課查詢是否成功。

[Workers AI 免費額度](https://developers.cloudflare.com/workers-ai/platform/pricing/) 為每日 10,000 Neurons，由同一帳號的 Workers AI 用量共用；付費方案超額可能計費。

### 4. 驗證 Worker 正常運作
用瀏覽器開啟 `https://你的worker網址.workers.dev/health`，若看到：
```json
{"ok":true,"service":"scheduler-ai-proxy","model":"gpt-6-luna","fastMode":true,"configured":true,"providers":{"openai":true,"gemini":false,"workersAi":true}}
```
代表 Worker 已部署且偵測到所需環境變數。金鑰權限和模型回覆仍需登入排課網站後實際試問，例如「列出下週待確認的課」。

### 5. 將 Worker 網址填入網站（讓所有教練直接共用）
1. 開啟 [index.html](index.html)，找到頂端的 `<script type="application/json" id="aiConfig">`：
   ```json
   {
     "workerUrl": "https://你的worker網址.workers.dev",
     "model": "gpt-6-luna"
   }
   ```
2. 填入你的 Worker 網址並推送到 GitHub Pages，所有授權教練登入後即可直接在頁面最上方使用 AI助理，**無需個別設定任何金鑰**。教練可在「代理設定」切換 GPT-6 Luna、Gemini 3.5 Flash-Lite 或 gpt-oss-20b；選擇只儲存在目前瀏覽器，共用網址與網站預設不受影響。

> **搶先測試**：可以先將新版部署到測試 Worker，再讓本機 `index.html` 的 `aiConfig.workerUrl` 指向它。若要切回 Gemini，將 `aiConfig.model` 和 Worker 的 `AI_MODEL` 設回 `gemini-3.5-flash-lite`，並保留 `GEMINI_API_KEY`。

### 對話記憶更新
AI 助理每次會附上最近 15 輪完整對話。套用此版本時，請依步驟 2 同步重新部署 `ai-proxy/worker.js`，將代理的訊息上限更新為 38；舊版代理的 20 則上限無法容納完整歷史。GitHub Pages 更新不會自動部署 Cloudflare Worker。對話仍只保留於目前頁面，重新整理或清空對話後會重置。
