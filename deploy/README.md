# 正式站 systemd 設定

這兩個檔是 `/etc/systemd/system/` 上 `trn-backend`、`trn-rooms` 的 repo 版本。改了之後要手動同步到伺服器：

```sh
sudo cp deploy/trn-rooms.service deploy/trn-backend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl restart trn-rooms trn-backend
```

`trn-rooms` 加了 `--ws-ping-interval 25 --ws-ping-timeout 60`：uvicorn 預設 20 秒收不到 pong 就以 1011 關閉連線，手機網路短暫卡住時太容易被誤判。斷線後前端會自動重連（見 `frontend/src/rooms/useRoom.ts`），房間服務會保留座位 `RESUME_GRACE_S` 秒。
