# 專案工作規則

## Git 提交與推送
- 每次完成程式碼修改並通過驗證後，**請直接執行 `git commit` 並推送到 GitHub 的 `origin/main` 分支**（例如 `git push origin HEAD:main`），不需另外詢問確認。
- 提交時**只暫存並提交本次任務修改的檔案**，不要將工作區內不相關的既有變更或未追蹤檔案一併納入。
- 若本機 Git 未設定預設作者資訊，提交時可使用 `-c user.name="Antigravity" -c user.email="antigravity@local"`。
- 推送完成後，在回覆中附上 commit hash 與變更摘要即可（GitHub Pages 會由 `origin/main` 自動部署）。
