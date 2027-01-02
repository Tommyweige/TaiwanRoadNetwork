# 免費合法店家品質資料與 Google Pro 免費額度上限調查

- **Issue**：#145（相關舊票：#127、#128；Map：#143）
- **調查日期**：2027-01-02
- **分支**：`research/free-places-quality-quota`（調查封存分支，不合併、不開 PR）
- **前提約束**：不違反 Google Maps Platform ToS，且維持 **NT\$0／月**

---

## 結論摘要

1. **Google Text Search (New) Pro 免費額度確為 5,000 次／月（每 billing account、獨立 SKU）**；現行 [google_text_search.py](../../backend/app/places/google_text_search.py) 的 `GOOGLE_PRO_FIELD_MASK` 五個欄位皆未超出 Pro 級，沒有誤升 Enterprise 的風險。
2. **實際可支撐的計算次數（以本機硬上限 4,500 次／月估算）**：單選 1 類約 **150 次計算／日**、2 類約 **75 次／日**、3 類約 **50 次／日**；混合情境（假設平均 1.55 次／solve）約 **97 次／日**。選 4–5 類會直接回傳 `None` 改走本地備援，不消耗額度。
3. **Billing 安全邊界**：Google Cloud **Budget Alerts 不會自動停用 API**；唯一原生硬上限是 Console 的 **Requests per day** 配額。現行 `DEFAULT_DAILY_CAP = 950`（搭配 Console 1,000／日）是為了容許單日爆發流量，代表月上限保護目前**依賴本機 SQLite `pro_search_quota`**；若資料庫遺失或被繞過，理論最大帳單風險可達 31,000 次／月（超過 5,000 次後約 US\$32／1,000 次，約 US\$832／月）。
4. **本地免費兜底最佳組合（NT\$0／月、可永久快取、合規）**：
   - 以 **Overture Maps Places**（多授權、主力 `CDLA-Permissive-2.0` + Foursquare `Apache-2.0`，每月釋出）取代餐廳類靜態 OSM，保留 OSM 的非餐飲層（便利商店／公園／景點）— 已有暫停分支 `feat/overture-places-fallback` 雛形。
   - **但不可高估 Overture 的台灣 `operating_status`**：截至 `2026-10-21.0`，全球 `operating_status` 填充率僅 **32.54%**（主要由 BrightQuery 帶動歐美覆蓋），台灣資料目前多為 `NULL`；且必須搭配白名單過濾與自家 `overrides` JSON。
   - **最佳零成本歇業／品質補強**：維持既有 **Google Maps URLs 導流**（免 Key、免費、無額度限制，含 `query_place_id`）讓使用者開啟完整卡片確認評分／當日營業／價位，並加上輕量的**匿名單店「回報已歇業」機制**寫入獨立 `overrides`（需簡易驗證／多筆門檻防惡意下架，且**嚴禁**把 Google Places 回傳內容寫回 `overrides`）。
   - **政府稅籍資料**（財政部營業中／停業）雖為免費且每日更新，但缺乏品牌店名與經緯度，適合作為**輔助參考而非主資料源**。
5. **評分／價位／當日營業狀態**：在 NT\$0／月前提下，沒有任何合法開放資料能對齊 Google 評分與即時營業時間；切勿把 `rating`／`currentOpeningHours`／`priceLevel` 加進 Text Search Pro。若日後流量顯示強烈需求，只能考慮獨立按需呼叫 **Place Details (Enterprise)**（獨立 1,000 次／月免費額度，見 #128 留言）。

---

## 1. Google Places API (New) — 價格、免費額度、硬上限與 ToS

### 1.1 官方 SKU 與每月免費額度

自 2025 年 3 月 1 日起，Google Maps Platform 由原本的「通用 US\$200／月抵用金」改為**依 SKU 各自獨立的每月免費額度**（不可跨 SKU 挪用、不滾存；請求一律依 `X-Goog-FieldMask` 中**最高等級的欄位**計價）：

| SKU | 觸發欄位（摘要） | 每月免費額度 | 超額起始單價（0–100k，全球牌價） | 備註 |
| --- | --- | --- | --- | --- |
| **Text Search Essentials (IDs Only)** | 僅 `places.id`（及 `places.name`、`places.attributions`） | **無上限** | **\$0** | [google_place_id.py](../../backend/app/places/google_place_id.py) 鎖定 `places.id` 即命中此 SKU |
| **Text Search Essentials** | 部分基礎欄位 | 10,000 次／月 | 依官方定價表 | 一般含店名與座標已屬 Pro |
| **Text Search Pro** | `displayName`、`location`、`businessStatus`、`formattedAddress`、`accessibilityOptions` 等 | **5,000 次／月** | **US\$32.00／1,000 次** | [google_text_search.py](../../backend/app/places/google_text_search.py) 現行鎖定此層 |
| **Text Search Enterprise** | `rating`、`userRatingCount`、`currentOpeningHours`、`regularOpeningHours`、`nationalPhoneNumber`、`websiteUri`、`priceLevel` 等 | **1,000 次／月** | **US\$35.00／1,000 次** | 任一欄位混入 Pro 請求即整筆升等、免費額度砍至 1/5 |
| **Text Search Enterprise + Atmosphere** | 評論、氛圍欄位等 | **1,000 次／月** | **US\$40.00／1,000 次** | — |
| **Place Details Pro** | 單店基礎詳情 | **5,000 次／月** | US\$17.00／1,000 次 | 與 Text Search 分開計額 |
| **Place Details Enterprise** | 單店評分、營業時間等 | **1,000 次／月** | US\$20.00／1,000 次 | 若未來做「點單店按需查評分」可評估此 SKU（獨立額度） |

> 來源：[Google Maps Platform Pricing](https://developers.google.com/maps/billing-and-pricing/pricing)、[Places API Usage and Billing](https://developers.google.com/maps/documentation/places/web-service/usage-and-billing)、[Place Data Fields (New)](https://developers.google.com/maps/documentation/places/web-service/data-fields)、[Text Search (New)](https://developers.google.com/maps/documentation/places/web-service/text-search)。

### 1.2 核對本機 `GOOGLE_PRO_FIELD_MASK`

[google_text_search.py:39-42](../../backend/app/places/google_text_search.py#L39-L42)：

```python
GOOGLE_PRO_FIELD_MASK = (
    "places.id,places.displayName,places.location,"
    "places.businessStatus,places.formattedAddress"
)
```

- `places.id`：Essentials (IDs Only)
- `places.displayName`、`places.location`、`places.businessStatus`、`places.formattedAddress`：皆屬 **Text Search Pro**
- **核對結果**：安全，未包含任何 Enterprise 或 `*` 萬用字元欄位，確認命中 **Text Search Pro（5,000 次／月免費）**。

[google_place_id.py:30-31](../../backend/app/places/google_place_id.py#L30-L31)：

```python
GOOGLE_PLACES_FIELD_MASK = "places.id"
```

- **核對結果**：嚴格鎖定 `places.id`，命中 **Essentials (IDs Only)（\$0、無上限）**，不消耗 Pro 額度。

### 1.3 Billing 與硬上限現實（重要風險）

- **Cloud Billing Budgets & Alerts 不會停用 API**：達到預算門檻只會寄送通知，帳單會繼續累積（且有報表延遲）。
- **Google 原生唯一的硬停機制**：在 Cloud Console → **APIs & Services → Places API (New) → Quotas** 調降 **Requests per day**（太平洋時間午夜重置），觸頂後 API 直接拒絕請求。
- **現行設定的風險差距**：
  - [google_text_search.py:53-54](../../backend/app/places/google_text_search.py#L53-L54) 預設 `DEFAULT_DAILY_CAP = 950`、`DEFAULT_MONTHLY_CAP = 4500`；Console 設 1,000／日。
  - 這樣設計可容許發表當日爆發流量（不超過 950 次／日），但也代表**守住 5,000 次／月完全依賴本機 SQLite 的 `pro_search_quota`**。
  - 若要**完全不靠應用層**就保證絕對 NT\$0／月，Console 的 `Requests per day` 必須壓到 `⌊5,000 / 31⌋ = 161 次／日`（會犧牲單日爆發能力）。
  - **必須維持 API Key 限制**：僅限伺服器 IP 與 Places API (New)，避免金鑰外洩被濫刷。
- **無免費額度例外注意事項**：Quotas 執行有極短延遲，建議保留緩衝（現行 4,500／5,000 屬合理做法）。

> 來源：[Google Cloud API Quotas / Cap Usage](https://developers.google.com/maps/optimization-guide)（亦見 Cloud Console Quotas 設定與 [API Security Best Practices](https://developers.google.com/maps/api-security-best-practices)）。

### 1.4 ToS 快取／儲存限制與 `place_id` 例外

依 **Google Maps Platform Terms of Service §3.2.3** 與 **Service Specific Terms**：

- **一般禁止**：不得預抓（pre-fetch）、建立索引、永久儲存、快取或重新散布 Google Maps Content（店名、地址、營業狀態、評分、照片等），亦不得用來建立或補強自有替代資料庫。
- **`place_id` 例外（Google ID Caching）**：官方明文允許**無限期快取與儲存 `place_id`**（[google_place_id.py](../../backend/app/places/google_place_id.py) 設 365 天重新整理，完全合規）。
- **經緯度暫存例外**：`lat`／`lng` 最多僅可暫存 **連續 30 個日曆天**，期滿必須刪除。
- **本專案合規檢查**：
  - [google_text_search.py](../../backend/app/places/google_text_search.py) **沒有**把 `displayName`、`businessStatus`、`location`、`formattedAddress` 寫入 SQLite，僅保存匿名計數器 `pro_search_quota` → **合規**。
  - `feat/overture-places-fallback` 分支的 `overture.py` 也明確規範**嚴禁**把 Google Places 欄位寫入 `overrides` JSON → **合規**。

> 來源：[Google Maps Platform Terms of Service](https://cloud.google.com/maps-platform/terms)、[Google Maps Platform Service Specific Terms](https://cloud.google.com/maps-platform/terms/maps-service-terms)、[Places API Policies](https://developers.google.com/maps/documentation/places/web-service/policies)、[Place IDs Documentation](https://developers.google.com/maps/documentation/places/web-service/place-id)。

---

## 2. Overture Maps Places 評估

### 2.1 釋出節奏、資料保留與近期變更

依官方 [release-calendar.json](https://docs.overturemaps.org/release-calendar.json) 與 [Releases 文件](https://docs.overturemaps.org/release-calendar/)：

- **節奏**：**每月一次**（日期版本格式 `YYYY-MM-DD.x`），通常落在每月第三週週三前後；每季標記 `majorChangeMonth: true` 供重大 schema 變更。
- **近期實際釋出紀錄**（截至 2027-01-02）：
  - `2026-10-21.0`（schema `v2.0.0`）：Places 達 **8,840 萬筆**（+8.5%），新增 Uberall、Birdeye、OpenTravel 來源，BrightQuery 擴展西歐。
  - `2026-11-18.0`（schema `v2.0.0`）：Places 達 **9,030 萬筆**（+2.1%）。
  - `2026-12-16.0`（schema `v2.1.0`，`majorChangeMonth: true`）：Places 達 **9,900 萬筆**（+9.7%），Foursquare 導入新版 quality scorecard 過濾；全域 GeoParquet 1.1 `bbox` 欄位順序更新為 `xmin, ymin, xmax, ymax`。
  - 預定下次釋出：`2027-01-20.0`、`2027-02-24.0`、`2027-03-24.0`（major）。
- **資料保留政策**：官方公開雲端儲存（S3／Azure）僅保留最近 **60 天（約 2 個月版本）**以符合 GDPR 等隱私法規，因此需要自行保留重建腳本與產出的本地 parquet。

### 2.2 授權條款（可合法永久快取與商用）

- Overture Maps Places 採**多授權（per-record）**結構，**不含 OpenStreetMap 資料**，沒有 ODbL 的 share-alike（相同方式分享）義務：
  - 主力來源（Meta、Microsoft、BrightQuery、Uberall 等）：**CDLA-Permissive-2.0**（允許免費使用、修改、快取、商用、散布，僅需保留授權聲明）。
  - Foursquare Open Source Places：**Apache-2.0**。
  - AllThePlaces：**CC0-1.0**。
- **結論**：完全合法可永久快取於本機 `places.parquet`，並可與既有 OSM 層並存（各自標示來源與保留授權聲明）。

> 來源：[Overture Attribution and Licensing](https://docs.overturemaps.org/attribution/)、[Overture Places Guide](https://docs.overturemaps.org/guides/places/)、[Overture Places Schema Reference](https://docs.overturemaps.org/schema/reference/places/place/)。

### 2.3 台灣覆蓋率、`operating_status` 現實與 `feat/overture-places-fallback` 現況

- **Schema 定義**：`operating_status` 支援 `open`、`temporarily_closed`、`permanently_closed`（當判定為 `permanently_closed` 時，`confidence` 自動設為 `0`）。值由多個來源多數決得出，無足夠訊號時為 `NULL`。
- **全球 vs 台灣現實**：
  - `2026-10-21.0` 全球 `operating_status` 覆蓋率從 **23.74% 升至 32.54%**（主要由 BrightQuery 在歐美擴張帶動，非全球平均）。
  - 專案既有暫停分支 `feat/overture-places-fallback` 的實測註記（`backend/app/places/overture.py`）指出：**台灣餐飲資料的 `operating_status` 目前大多為 `NULL`**，無法單靠它排除已歇業店家。
- **雜訊特性（來自 `feat/overture-places-fallback` 台北／台中／高雄實測與測試）**：
  - 含 Meta 粉專／社團頁面、公司行號、設備供應商、書店、服飾／美髮誤標（例：`Qmomo`、`Casa & Cafe` 家具、`大灣燒烤` 設備行）。
  - 因此不能只靠店名關鍵字分類，必須先做 `taxonomy.primary` 白名單過濾 + `confidence >= 0.7` + SEO 管線字尾清理 + 50m 去重（優先中文名）。
  - `overture.py` 目前只排除 `operating_status == "permanently_closed"`，**尚未排除 `temporarily_closed`**；若後續啟用該分支，建議同步評估是否一併排除 `temporarily_closed`（視台灣實際出現量而定）。

### 2.4 維護成本評估：每季 vs 每月重建

- **既有資產**：暫停分支 `feat/overture-places-fallback` 已有 `backend/app/places/overture.py`、`scripts/build_overture_places.py`（含 `--nodes` 路網節點吸附）與單元測試 `backend/tests/test_overture.py`（`taxonomy`／`categories` 欄位已做相容判斷）。
- **缺口**：
  - 每月重建約需：下載台灣 bbox 子集（DuckDB 遠端查詢 GeoParquet）→ 執行 `build_overture_places.py`（含 `overrides.json` 與路網 `nodes.parquet` 吸附）→ 抽樣驗收 → 替換 `places.parquet`。每次約 **10–30 分鐘**（含網路與驗證）。
  - **每季（對齊 Overture 的 `majorChangeMonth`：3/6/9/12 月）**更新已足以維持兜底表新鮮度，且可避開每月 schema 微調與重複驗收成本；每月只保留「重大異常或使用者回報累積時」手動重跑。

---

## 3. 其他免費、合法（NT\$0／月）的品質與歇業訊號來源

| 來源／機制 | 費用／授權 | 涵蓋資訊 | 台灣餐飲實用性 | 建議角色 |
| --- | --- | --- | --- | --- |
| **Foursquare Open Source Places (FSQ OS Places)** | NT\$0／月、`Apache-2.0` | 每月更新、全球 1 億+ POI，含 `date_closed` 欄位 | 已是 Overture Places 主要來源之一（2026-12 起改用新 quality scorecard） | **不需另行串接**，直接從 Overture 取得整合後結果即可 |
| **OpenStreetMap（Lifecycle tags）** | NT\$0／月、`ODbL` | `disused:amenity=*`、`abandoned:amenity=*`、`check_date`、`opening_hours` | 台灣都會區便利商店／公園／景點覆蓋佳，但餐飲歇業更新慢、`opening_hours` 與價位稀疏 | **維持既有便利商店／公園／景點層**；餐飲類退居備援或由 Overture 取代 |
| **財政部營業（稅籍）登記資料集**（`data.gov.tw`：[營業中 #9400](https://data.gov.tw/dataset/9400)、停業 `BGMOPEN1X.csv` 註） | NT\$0／月、`政府資料開放授權條款-第1版`（須顯名） | 每日更新、170 萬+ 筆；區分「營業中」／「停業」／非營業中 | **限制大**：登記商號常與招牌／品牌名不同（如 `○○有限公司`）、無經緯度、免用統一發票攤商覆蓋不一致，需地址正規化與 geocoding | **不建議作為主來源**；僅在日後想批次核對特定門市疑慮時當輔助查核 |
| **輕量匿名「回報已歇業」＋簡易驗證** | NT\$0／月（第一方資料） | 使用者直接回報特定 `place_id` 已歇業／分類錯誤 | **最精準且即時**；可寫入獨立 `overrides.json` 或 SQLite，跨越 Overture／OSM 重建仍保留；且屬第一方資料，**完全不受 Google ToS 限制** | **高度推薦**（延續 #128）。為防惡意洗掉正常店，需加簡易門檻（如同店 ≥2 個不同 IP／匿名 token 回報、或人工審核後才進正式清單；單一 IP 限流） |
| **Google Maps URLs 導流（`query_place_id`）** | NT\$0／月、**免 API Key、無額度限制** | 直接開啟 Google 地圖原生 App／網頁完整卡片（評分、評論、當日營業、價位、照片） | 100% 即時且合法；前端 [nearbyPlaces.ts](../../frontend/src/components/nearbyPlaces.ts) 已實作 `https://www.google.com/maps/search/?api=1&query=...&query_place_id=...` | **維持作為主要品質確認出口**；搭配免費無上限的 `google_place_id.py`（IDs Only）讓備援店也能精準開到正確 Google 卡片 |

> 註：停業資料集檔案位於財政部 `https://eip.fia.gov.tw/data/BGMOPEN1X.csv`（每日更新），政府資料開放平臺主資料集「全國營業(稅籍)登記資料集（營業中）」為 `https://data.gov.tw/dataset/9400`；停業專屬頁面請以 `data.gov.tw` 搜尋「全國營業(稅籍)登記(停業)資料集」確認最新 dataset ID。
> 來源：[OSM Lifecycle prefix](https://wiki.openstreetmap.org/wiki/Lifecycle_prefix)、[Google Maps URLs Get Started](https://developers.google.com/maps/documentation/urls/get-started)、[政府資料開放平臺 #9400](https://data.gov.tw/dataset/9400)。

---

## 4. 實際可支撐的使用量試算（Google Pro 免費額度）

### 4.1 程式實際呼叫行為

依 [google_text_search.py](../../backend/app/places/google_text_search.py) 與 [service.py](../../backend/app/service.py)：

- 每次 `solve` 若帶 `categories` 且未命中記憶體 LRU 快取，會呼叫 `GoogleProTextSearch.search(categories, mlon, mlat, radius_m=3000.0)`：
  - **每選 1 個類別 = 1 次 Text Search Pro 請求**（`maxResultCount=20`）。
  - `MAX_PRO_CALLS_PER_SOLVE = 3`：一次選 **1–3 類**會發起 **1–3 次**請求；選 **4–5 類**直接回傳 `None`，改走本地備援（**0 次 Pro 請求**）。
- `_reserve_calls(len(chosen))` 在發出 HTTP 請求**前**就會先扣除配額（fail-closed 保險策略），因此上游逾時／429／空結果仍會佔用配額。
- `service.py` 的記憶體 LRU 會對「相同朋友座標（小數點 6 位）＋目標＋類別」去重，但移動圖釘、切換類別或重啟服務都會重新觸發 API 呼叫。
- `DEFAULT_PER_IP_HOURLY_CAP = 15`（單位是 Pro API 請求數，非 solve 數），單一 IP 每小時最多觸發 5–15 次 live 查詢（視選幾類）。
- `google_place_id.py`（IDs Only）**不計入**下方 4,500／5,000 次上限。

### 4.2 每月／每日可支撐的 `solve` 次數

| 單次查詢選取類別數 | 每次 solve 消耗 Pro 次數 | 本機月上限（4,500 次）可支撐 | Google 免費上限（5,000 次）可支撐 | 單日爆發上限（`daily_cap=950`） |
| --- | --- | --- | --- | --- |
| 1 類（如只選「火鍋」） | 1 次 | **4,500 次／月**（≈ **150 次／日**） | 5,000 次／月（≈ 166 次／日） | 950 次（吃掉月上限 21%） |
| 2 類（如「火鍋＋燒肉」） | 2 次 | **2,250 次／月**（≈ **75 次／日**） | 2,500 次／月（≈ 83 次／日） | 475 次（吃掉月上限 21%） |
| 3 類（允許最大值） | 3 次 | **1,500 次／月**（≈ **50 次／日**） | 1,666 次／月（≈ 55 次／日） | 316 次（吃掉月上限 21%） |
| 4–5 類 | **0 次**（跳過 Google） | 無上限（全走本地備援） | 無上限 | — |
| **混合估算**（60% 1類 / 25% 2類 / 15% 3類） | 平均 **1.55 次** | **≈ 2,903 次／月**（≈ **97 次／日**） | ≈ 3,225 次／月（≈ 107 次／日） | ≈ 612 次（吃掉月上限 21%） |

### 4.3 關鍵容量判讀

- **平常流量（< 80 次 solve／日）**：Google Pro 免費額度綽綽有餘，絕大多數使用者都會拿到即時 `OPERATIONAL` 店家清單。
- **社群爆量風險**：若一天打滿 `daily_cap=950`，只需約 **4.7 天**就會耗盡當月 4,500 次上限，剩餘 25 天全部退回本地備援 — 這正是本地兜底表品質（Overture + `overrides` + 歇業回報）依然重要的原因。
- **若只靠 Console 嚴守 NT\$0／月**：31 天月分下安全日上限為 `⌊5,000 / 31⌋ = 161 次／日`（約 104 次混合 solve／日）。是否要從 1,000／日下修到 161／日，取決於團隊更重視「發表日爆發體驗」還是「零機率誤扣帳單」。

---

## 5. 建議後續行動（交由 Map #143 決策）

1. **維持現狀的 Google 合規架構**：不改動 `GOOGLE_PRO_FIELD_MASK` 與 `GOOGLE_PLACES_FIELD_MASK`；維持 Google Maps URLs（含 `query_place_id`）作為評分／當日營業／價位的免費出口。
2. **補齊 billing 安全紀錄**：確認 Cloud Console API Key 已限制伺服器 IP 與 API 範圍，並決定 Console `Requests per day` 維持 1,000（容許爆發、靠 SQLite 守月上限）或保守壓至 161（純原生 NT\$0 硬上限）。
3. **重啟並收斂 `feat/overture-places-fallback`（#127）**：補查 `temporarily_closed` 處理策略與最新 `2026-12-16.0` GeoParquet `bbox` 相容性，並改採**每季重建**（對齊 3/6/9/12 月 `majorChangeMonth`）以壓低維運工時。
4. **實作第一方輕量回報機制（#128）**：在店家卡片加上「回報已歇業／分類錯誤」捷徑，先採「獨立 SQLite / JSON + 簡易驗證門檻」或既有 Google 表單半自動匯入 `overrides.json`；**絕不混入任何 Google Places API 欄位**。
5. **暫緩導入稅籍資料與 Place Details Enterprise**：等 Cloudflare Web Analytics 與 `pro_search_quota` 累積真實流量數據後，再決定是否需要單店按需查詢評分（獨立 1,000 次／月免費額度）。
