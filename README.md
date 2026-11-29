# 台灣道路網路演算法遊樂場

在台灣真實道路網上放幾位朋友的位置，看最短路徑演算法怎麼搜尋，並找出大家碰面的集合點。這是用來學習和觀察演算法的玩具，不是導航產品。

能做的事：

- 在台灣地圖上點出 2 到 10 位朋友，每個位置會吸附到最近的可開車道路。
- 對每位朋友各跑一次 Dijkstra，依你選的目標找出集合點：
  - **大家都近**（預設）：所有朋友的道路距離加起來最短。
  - **沒人太遠**：開最遠的那位朋友，距離盡量短。
- 先選想去的種類（火鍋、燒肉、咖啡廳、餐廳、便利商店），再列出對大家最公平的真實店家：店名、類別、縣市和區，以及每人的道路距離。點一家店就畫出每人的路線，也可以把結果複製或分享到 LINE。店不會畫成地圖上的點。
- 用顯卡播放每位朋友的搜尋動畫（各自一種顏色、同時播放），可以暫停、單步前進、單步後退、重播、直接跳到結果。

全程在自己電腦上計算，不用付費 API。只有地圖圖磚會從 OpenStreetMap 線上載入。

## 需求

- Windows 10 或 11
- Python 3.12
- Node.js 22（內含 npm）
- git
- 磁碟空間 1 GB 以上（台灣 OSM 資料約 330 MB，加上預處理快取）
- 記憶體建議 16 GB 以上（預處理尖峰約 11 GB）

以下指令都在 **PowerShell** 執行。除非特別說明，都在專案根目錄（`TaiwanRoadNetwork`）下執行。

## 安裝與啟動

### 1. 下載專案

```powershell
git clone https://github.com/Tommyweige/TaiwanRoadNetwork.git
cd TaiwanRoadNetwork
```

### 2. 建立 Python 虛擬環境並安裝套件

```powershell
py -3.12 -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

之後的指令都直接呼叫 `backend\.venv\Scripts\python.exe`，不需要先啟用虛擬環境（也就不會碰到 PowerShell 執行原則的限制）。

### 3. 下載台灣 OSM 資料

```powershell
backend\.venv\Scripts\python.exe -u scripts\download_osm_data.py
```

從 Geofabrik 下載約 330 MB 的 `taiwan-latest.osm.pbf`，存到 `backend\data\`。檔案已存在時會略過；要重新下載請加 `--force`。

### 4. 預處理（約 2 分鐘）

```powershell
$env:PYTHONUTF8 = "1"
backend\.venv\Scripts\python.exe -u scripts\preprocess_osm.py
```

這一步會建好路網（路口與道路）、縣市區界線和附近地點的快取，存到 `backend\data\cache\`。記憶體尖峰約 11 GB，執行時先關掉其他吃記憶體的程式。

可用 `--pbf <檔案>` 指定其他 PBF，用 `--out <資料夾>` 指定其他快取位置。

### 5. 啟動後端（埠 8000）

```powershell
backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --port 8000
```

這個視窗保持開著。後端預設讀 `backend\data\cache`；快取放在別處時，啟動前先設環境變數 `TRN_CACHE_DIR`，例如 `$env:TRN_CACHE_DIR = "D:\其他位置\cache"`。還沒有快取時後端照樣能啟動，但找集合點會回報「尚未載入道路資料」。

### 6. 啟動房間（埠 8001，要一起看地圖才需要）

再另開一個 PowerShell 視窗：

```powershell
backend\.venv\Scripts\python.exe -m uvicorn app.rooms:app --app-dir backend --port 8001
```

這個程式只記住房間裡每位朋友的位置，不算路、也不用道路快取。沒有啟動時，一個人自己放朋友、找集合點都不受影響。關掉這個視窗，房間和位置就消失，不會寫進檔案，也不會上傳到別處。

連線意外中斷時，瀏覽器會自動用同一個座位重新加入（約 30 秒內重試），房間會替斷線的人保留座位 60 秒。正式站的 systemd 設定在 `deploy/`。

### 7. 另開一個 PowerShell 視窗，安裝並啟動前端

```powershell
cd frontend
npm ci
npm run dev
```

請用 `npm ci`，不要用 `npm install`（原因見下方「已知問題」）。前端開發伺服器會把 `/api` 轉給 `http://127.0.0.1:8000` 的後端，把 `/rooms` 轉給 `http://127.0.0.1:8001` 的房間程式。

### 8. 打開瀏覽器

前往 <http://localhost:5173>（Vite 預設網址；若埠被占用，以 `npm run dev` 顯示的網址為準）。

## 使用方式

1. **放朋友**：在地圖上點一下，就放一位朋友。最少 2 位、最多 10 位。
2. **改位置**：直接拖曳地圖上的朋友標記。
3. **改名**：在朋友清單的名字欄位直接修改。
4. **刪除**：按朋友名字旁的「移除」。
5. **選目標**：按「大家都近」或「沒人太遠」。
6. **設動畫總長**：在「動畫總長（秒）」輸入 1 到 120 秒，預設 5 秒。
7. **找集合點**：先選想去的種類，再按「找集合點」。列出最公平的真實店家、縣市區，以及每人的道路距離。點一家就畫出路線，也可以複製文字貼到 LINE。
8. **播放控制**：
   - 「播放」／「暫停」／「繼續」：開始或暫停搜尋動畫。
   - 「上一步」／「下一步」：一次移動總長的 1/50。
   - 「重播」：從頭播放。
   - 「跳到結果」：直接顯示搜尋完的畫面。

## 一起看同一張地圖

一個人用的時候不用開房間。要跟朋友看同一張地圖時，先把上面的房間程式和網頁都開在同一台電腦。

1. 在「找集合點」裡按「開房間」。密碼可以不填；不填表示知道 4 位數代碼就能加入。
2. 把代碼給朋友。朋友用瀏覽器打開**這台電腦**的網頁，輸入代碼（有設密碼就一併輸入），按「加入房間」。
3. 每人只能拖曳自己的朋友。其他人的位置會即時更新，不能替別人移動。
4. 「找集合點」仍由這台電腦的後端（埠 8000）計算。房間程式只同步位置。
5. 離開房間，或關掉房間程式，就回到自己放朋友的用法。

同一台電腦自己開兩個瀏覽器分頁，也可以互相加入，用來先試。

朋友在同一個網路、要用自己的電腦打開時，啟動前端改成：

```powershell
npm run dev -- --host
```

請他們打開 `http://<這台電腦的區網 IP>:5173`（IP 可用 `ipconfig` 查看）。網頁、後端和房間程式都留在這台電腦；瀏覽器只連這個網址。這個程式不綁網域。以後若要把網址指到自己的網域，那是 DNS 的事，不在這裡設定。

## 已知問題：npm 10.9.9 會當掉

npm 10.9.9 在需要重新解析相依套件時會當掉。

- 安裝套件一律用 `npm ci`，它照 `package-lock.json` 安裝，不會重新解析。
- 要新增套件時，必須指定確切版本，並加上 `--before=<日期>`，例如：

  ```powershell
  npm install 套件@1.2.3 --before=2026-11-13
  ```

## 跑測試

推上 GitHub 後 CI 會自動跑後端 ruff、pytest 與前端 lint、測試、build；本機可用相同指令。

後端測試和 lint（在專案根目錄）：

```powershell
backend\.venv\Scripts\python.exe -m pytest
backend\.venv\Scripts\ruff.exe check backend scripts tests
```

前端測試、lint 和型別檢查（在 `frontend` 資料夾，先跑過 `npm ci`）：

```powershell
cd frontend
npm test
npm run lint
npx tsc -p tsconfig.json
```

## 更新資料

OpenStreetMap 資料會持續更新。要換成最新資料，重新下載 PBF 再重跑預處理即可：

```powershell
backend\.venv\Scripts\python.exe -u scripts\download_osm_data.py --force
$env:PYTHONUTF8 = "1"
backend\.venv\Scripts\python.exe -u scripts\preprocess_osm.py
```

做完後重新啟動後端，讓它讀新的快取。

## 資料來源與授權

- 地圖圖磚和道路、行政區、地點資料都來自 OpenStreetMap，© OpenStreetMap contributors，以 ODbL 授權釋出（<https://www.openstreetmap.org/copyright>）。
- 台灣 OSM 資料從 Geofabrik 下載（<https://download.geofabrik.de/asia/taiwan.html>）。

## 已知限制

- 只算可開車的道路（含服務道路），遵守單行道方向；不算步行或大眾運輸。
- 不考慮轉彎限制。
- 地圖可以自由放大、縮小、平移。選點只沿台灣本島海岸線：海上，以及澎湖、金門、馬祖、大陸，不能選，也不檢查。
- 不含渡輪：和本島路網不相連時（例如綠島），會顯示「無法開車到達」，不計算集合點。
- 結果只限分析區域內，不保證是全台灣的最佳解。
- 可能還有其他同樣好的集合點，畫面只顯示其中一個。

## 專案結構

| 資料夾 | 說明 |
| --- | --- |
| `backend/app/` | FastAPI 後端：路網載入、道路吸附、Dijkstra、集合點計算、縣市區與附近地點查詢。`rooms.py` 是可另開的房間程式，只同步朋友位置 |
| `backend/data/` | 下載的 PBF 和預處理快取（不進 git） |
| `scripts/` | 下載 OSM 資料和預處理的腳本 |
| `tests/` | 後端 pytest 測試 |
| `frontend/` | React + MapLibre GL + deck.gl 前端（Vite） |
| `docs/spec.md` | 專案規格 |
| `docs/adr/` | 架構決策紀錄 |
| `GLOSSARY.md` | 專案用詞定義 |

架構決策紀錄：

- [0001 一次預處理全台灣道路，而不是每次從 PBF 切區域](docs/adr/0001-preprocess-whole-taiwan-once.md)
- [0002 用 MapLibre GL + deck.gl 取代 Leaflet](docs/adr/0002-maplibre-deckgl-instead-of-leaflet.md)
- [0003 房間由自己啟動的程式同步位置，不經雲端](docs/adr/0003-self-hosted-map-rooms.md)
