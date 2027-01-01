# 約哪見（meet-tw）｜台灣找集合點

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](./LICENSE)
[![Live Demo](https://img.shields.io/badge/Demo-meet.tommypan.com-C83E2B)](https://meet.tommypan.com/)

在台灣真實道路網上放上每位朋友的位置，一鍵找出大家最公平的聚餐集合點與附近真實店家，也能即時觀看最短路徑演算法的搜尋過程。

- **線上試用**：<https://meet.tommypan.com/>
- **原始碼與規劃**：<https://github.com/Tommyweige/meet-tw>（[Issues](https://github.com/Tommyweige/meet-tw/issues)）
- **問題回報**：<https://forms.gle/UAqCehRz3uKode969>
- **作者網站**：<https://tommypan.com/>

---

## 畫面預覽

| 五位朋友公平集合點（深色桌面版） | 三位朋友找火鍋集合點（淺色桌面版） |
| --- | --- |
| ![五位朋友公平集合點](./docs/images/five-friends-minimax.jpg) | ![淺色桌面版找火鍋](./docs/images/desktop-light-result.jpg) |

| 三位朋友找火鍋集合點（深色桌面版） | 手機版草稿多選與店家清單 | 多人共看房間 |
| --- | --- | --- |
| ![深色桌面版找火鍋](./docs/images/desktop-dark-result.jpg) | ![手機版草稿多選](./docs/images/phone-draft-shops.jpg) | ![多人共看房間](./docs/images/room-panel-taiwan.jpg) |

---

## 核心特色

- **全台灣真實路網**：一次預處理約 80 萬個路口、近 200 萬條道路，搭配 Numba 加速與 Web Worker 渲染，計算與介面互動都保持流暢。
- **兩種集合模式**：
  - **找集合點**（2–20 人）：支援 **`公平`**（讓最遠的人少開一點）與 **`省時`**（大家總車程最短），3 人以上提供即時跨策略雙指標（分鐘＋公里）對比；超過 10 人自動切換柔和聚光燈檢視。
  - **到指定地點**（1–20 人）：直接計算每位朋友到同一目的地的路線，並支援一鍵帶入「找集合點」裡已加的朋友。
- **附近店家推薦與草稿多選**：
  - 支援 **火鍋、燒肉、咖啡廳、便利商店、餐廳** 多選草稿（勾完按確認才一次搜尋，避免每點一個就重算），一次最多顯示 30 間並支援分類分頁與「顯示更多」。
  - 自動過濾不適合聚餐的雜訊（手搖飲連鎖、蝦皮店到店／包裹櫃、烤肉飯／便當、台灣菸酒、誤標小吃／早餐／冰店）。
  - 支援一鍵複製店家清單貼到 LINE 群組。
- **即時 Google 地圖店家搜尋 ＋ 免費額度雙重硬上限（\$0 方案）**：
  - 可選填 `GOOGLE_PLACES_API_KEY`，計算出折衷集合點後呼叫 1 次 **Google Places API (New) `Text Search Pro`**（只取 `places.id, displayName, location, businessStatus, formattedAddress`，排除 `CLOSED_PERMANENTLY` / `CLOSED_TEMPORARILY`），再接回本地 OSM 路網計算每位朋友的真實車程公平排序。
  - 內建 SQLite 匿名配額硬上限（預設每日 `950` / 每月 `4,500` / 單 IP 每小時 `15` 次，守住每月 5,000 次免費額度），不囤積 Google Pro 內容；超過額度或未設定 Key 時，自動無縫退回本地 O(1) 去重優化後的 OSM 資料表。
  - 單店 `place_id` 解析則走 **IDs Only** 免費 SKU（`X-Goog-FieldMask: places.id`，無限免費）。
- **多人共享地圖房間與防刷限流**：可另開輕量 `rooms.py` 服務同步最多 20 人位置（支援 4 位數房號、房主切換「僅限 GPS 定位／自由拖曳」模式、斷線快速清位與空房自動回收、手機長按或右鍵快速編輯／刪除成員、40 個迷因預設名、撞名自動補序號、12 小時自動過期與斷線重連）；API 與房間內建滑窗限流、總房間數上限與計算並發保護。
- **演算法視覺化**：按需載入搜尋動畫（每位朋友各自顏色同步擴散），支援暫停、單步前進／後退、進度拖曳、重播與跳到結果。
- **克制、清爽的介面**：支援淺色／深色／自動主題（全站 UI 與底圖同步切換）、捷運與站名圖層，針對電腦與手機（含 360px/375px 小螢幕）分別最佳化。

全程核心算路在自己的伺服器／電腦執行，不需要付費地圖 API。底圖圖磚與道路資料來自 OpenStreetMap / OpenFreeMap。

---

## 需求

- Python 3.12
- Node.js 22（內含 npm）
- git
- 磁碟空間 1 GB 以上（台灣 OSM 資料約 330 MB，加上預處理快取）
- 記憶體建議 16 GB 以上（預處理尖峰約 11 GB）

以下範例以 Windows **PowerShell** 說明（macOS / Linux 請改用 `.venv/bin/python` 與對應環境變數語法）。

---

## 本機安裝與啟動

### 1. 下載專案

```powershell
git clone https://github.com/Tommyweige/meet-tw.git
cd meet-tw
```

### 2. 建立 Python 虛擬環境並安裝套件

```powershell
py -3.12 -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

### 3. 下載台灣 OSM 資料

```powershell
backend\.venv\Scripts\python.exe -u scripts\download_osm_data.py
```

從 Geofabrik 下載 `taiwan-latest.osm.pbf`（約 330 MB）到 `backend\data\`。重抓請加 `--force`。

### 4. 預處理（約 2 分鐘）

```powershell
$env:PYTHONUTF8 = "1"
backend\.venv\Scripts\python.exe -u scripts\preprocess_osm.py
```

產生路網、縣市區界線與店家快取至 `backend\data\cache\`。

### 5. 啟動後端（埠 8000）

```powershell
backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --port 8000
```

可選環境變數請參考 [`.env.example`](./.env.example)：

| 變數 | 說明 | 預設值 |
| --- | --- | --- |
| `TRN_CACHE_DIR` | 預處理路網快取目錄 | `backend/data/cache` |
| `GOOGLE_PLACES_API_KEY` | 選填；啟用免費 `IDs Only` 與 `Text Search Pro` 即時搜店 | 未設定（退回本地 OSM） |
| `GOOGLE_PRO_SEARCH_ENABLED` | 選填；設為 `0` 可關閉即時 Google Pro 搜店 | `1`（有 Key 時啟用） |
| `GOOGLE_PRO_DAILY_CAP` / `GOOGLE_PRO_MONTHLY_CAP` | 選填；Google Pro 搜店每日／每月硬上限 | `950` / `4500` |
| `GOOGLE_PRO_PER_IP_HOURLY_CAP` | 選填；單 IP 每小時 Google Pro 搜店上限 | `15` |
| `TRN_GOOGLE_PLACE_CACHE` | `place_id` 與匿名額度計數 SQLite 路徑 | `<TRN_CACHE_DIR>/google_place_ids.sqlite` |

### 6. 啟動房間服務（埠 8001，要多人一起看地圖才需要）

```powershell
backend\.venv\Scripts\python.exe -m uvicorn app.rooms:app --app-dir backend --port 8001
```

### 7. 安裝並啟動前端

```powershell
cd frontend
npm ci
npm run dev
```

開啟 <http://localhost:5173>。

> **提醒**：請優先使用 `npm ci` 依照 `package-lock.json` 安裝相依套件（避開 npm 10.9.9 重新解析相依套件時可能當掉的已知問題）。

---

## 測試與檢查

CI（[`.github/workflows/ci.yml`](./.github/workflows/ci.yml)）會自動執行後端 `ruff`、`pytest` 與前端 `lint`、`test`、`build`。

```powershell
# 後端（專案根目錄）
backend\.venv\Scripts\python.exe -m ruff check backend scripts tests
backend\.venv\Scripts\python.exe -m pytest -q

# 前端（frontend 目錄）
cd frontend
npm run lint
npm test
npm run build
```

---

## 更新 OSM 資料

```powershell
backend\.venv\Scripts\python.exe -u scripts\download_osm_data.py --force
$env:PYTHONUTF8 = "1"
backend\.venv\Scripts\python.exe -u scripts\preprocess_osm.py
```

完成後重新啟動後端以載入新快取。

---

## 資料來源與授權聲明

- 地圖圖磚、道路、行政區與店家資料來自 **OpenStreetMap**（© OpenStreetMap contributors，依 **ODbL** 授權釋出：<https://www.openstreetmap.org/copyright>），透過 **OpenFreeMap** / **OpenMapTiles** 與 **Geofabrik** 取得。
- 捷運路線與顏色參考臺北捷運、桃園捷運、臺中捷運、高雄捷運公開資料。

---

## 已知限制

- 僅計算可開車道路（含服務道路），遵守單行道方向；尚未計算步行或大眾運輸時刻表。
- 不考慮轉彎限制與即時路況（預估時間以平均時速 40 公里粗估）。
- 選點限於台灣本島海岸線內，不含渡輪與離島（金門、澎湖、馬祖、綠島等）。
- 結果為演算法依圖論規則選出的公平解，可能存在其他同等接近的路口。

---

## 專案結構

| 資料夾 | 說明 |
| --- | --- |
| `backend/app/` | FastAPI 後端：路網載入、吸附、Dijkstra、集合點與公平店家排序、Google `IDs Only` / `Text Search Pro`（含配額硬上限）、`rooms.py` 共享房間 |
| `backend/tests/` | 後端單元測試（含 Google Places 免費 FieldMask 防護測試、店家過濾測試） |
| `frontend/` | React + TypeScript + MapLibre GL + deck.gl 前端（Vite） |
| `scripts/` | OSM 下載與預處理腳本 |
| `deploy/` | 正式站 systemd 與 Caddy 設定範本 |
| `docs/` | 規格文件與架構決策紀錄（ADR） |

架構決策紀錄：

- [0001 一次預處理全台灣道路，而不是每次從 PBF 切區域](docs/adr/0001-preprocess-whole-taiwan-once.md)
- [0002 用 MapLibre GL + deck.gl 取代 Leaflet](docs/adr/0002-maplibre-deckgl-instead-of-leaflet.md)
- [0003 房間由自己啟動的程式同步位置，不經雲端](docs/adr/0003-self-hosted-map-rooms.md)

---

## 問題回報與安全提醒

- 遇到問題或有功能建議，歡迎填寫 [Google 回饋表單](https://forms.gle/UAqCehRz3uKode969) 或到 [GitHub Issues](https://github.com/Tommyweige/meet-tw/issues) 開單。
- 公開回報時請勿貼上 API key、密碼或其他個人隱私資訊。

---

## 授權條款（License）

本專案採用 **GNU Affero General Public License v3.0（AGPL-3.0）** 授權，完整條款請參閱 [`LICENSE`](./LICENSE)。

若你修改本專案並透過網路對外提供服務，依 AGPL-3.0 規定須以相同授權公開修改後的原始碼。

---

Made by [Tommy Pan](https://tommypan.com/) · Live at [meet.tommypan.com](https://meet.tommypan.com/)
