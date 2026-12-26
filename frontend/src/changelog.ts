export interface ChangelogEntry {
  version: string;
  date: string;
  headline: string;
  items: string[];
}

export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "1.4.3";

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: "1.4.3",
    date: "2026-12-26",
    headline: "新增朋友長按／右鍵操作選單與搜尋排序最佳化",
    items: [
      "朋友清單與地圖圓點皆支援桌面右鍵、手機長按及「⋯」按鈕開啟操作選單，可手動搜尋更改地點、移到目前位置、地圖定位、改名或刪除（多人房間同步遵守房主「僅限 GPS」權限）。",
      "最佳化搜尋聯想排序：輸入「台北」等關鍵字時，名稱直接相符的地點（如臺北車站）會排在別名相符之前。",
      "自動精簡 Google 地圖店名後方「|」分隔的宣傳字樣，並修正鍵盤切換路線高亮、GPS 模式提示與橫向螢幕圖層選單版面。",
    ],
  },
  {
    version: "1.4.2",
    date: "2026-12-26",
    headline: "強化安全防護、手機版面與鍵盤無障礙體驗",
    items: [
      "強化連線安全與防濫用保護：補齊各 API 限流與房間密碼／代碼防護，升級 HTTPS 安全標頭與 WebSocket 來源驗證。",
      "最佳化鍵盤操作與無障礙體驗：彈窗支援焦點鎖定與關閉後還原、路線比較列表可用鍵盤切換高亮，並提升深色模式文字對比度。",
      "改善手機與橫向螢幕版面：調整面板高度上限、搜尋下拉選單與「…」選單圖層疊放，以及分頁圓點與複製連結提示。",
      "更新文案與隱私說明：明確標示 Google 地圖／OpenStreetMap 備援來源、LINE 分享補上預估車程分鐘數，並完整支援 20 位朋友改名與帶入目的地模式。",
    ],
  },
  {
    version: "1.4.1",
    date: "2026-12-26",
    headline: "新增房主可切換「自由拖曳／僅限 GPS」房間模式",
    items: [
      "開房時與房間內可由房主隨時切換「自由拖曳」或「僅限 GPS」模式（房主離開自動順位給下一位成員）。",
      "「僅限 GPS」模式下鎖定手動點地圖、搜尋與拖曳，改以「用我的位置」同步定位。",
      "最佳化多人房間：未放點成員不再顯示預設圓點、離線後快速自動清除，同瀏覽器重開連結直接回到原座位。",
    ],
  },
  {
    version: "1.4.0",
    date: "2026-12-26",
    headline: "串接即時 Google 地圖店家搜尋，排除已歇業店家",
    items: [
      "附近店家改為即時查詢 Google Places（Text Search Pro），再接回台灣真實路網依實際車程公平排序，自動剔除永久歇業與暫停營業店家。",
      "大幅改善店家數量與準確率（例如高雄燒肉範例從 4 間提升至 18 間營業中店家），並過濾燒肉飯／便當／包裹櫃／誤標小吃等非聚餐雜訊。",
      "內建每日與每月免費額度硬上限保護，超額時自動無縫退回本地 OpenStreetMap 資料。",
      "最佳化店家搜尋與排序效能（本地備援搜尋從 14.5 秒壓至 0.4 秒），並補齊房間上限、流量管制與單 IP 保護。",
    ],
  },
  {
    version: "1.3.0",
    date: "2026-12-26",
    headline: "新增可翻頁使用說明卡片、隱私說明與分享預覽圖",
    items: [
      "首次造訪時提供 4 頁可翻頁、可滑動的使用說明卡片（支援鍵盤左右鍵與 Esc），最後一頁內建 3 組台灣範例（台北找火鍋／台中喝咖啡／高雄吃燒肉），不用找朋友就能 3 秒看懂結果。",
      "清楚標示免登入、不長期留存定位紀錄、房間 12 小時自動過期，不開 GPS 也能直接搜尋或點地圖。",
      "調整說明文案為更誠實的「沿台灣實際道路算出折衷的集合點」（平均時速 40 公里粗估，未含即時路況）。",
      "更新 LINE / Threads 分享預覽圖為 1200×630 多路線與店家實景卡片。",
      "之後可隨時從空白右欄或地圖左下角「i」選單點選「使用說明」再次開啟。",
    ],
  },
  {
    version: "1.2.0",
    date: "2026-12-26",
    headline: "支援 20 位朋友與 30 間店家分段瀏覽",
    items: [
      "單次集合點與共享房間上限放寬至 20 位朋友，超過 10 位時路線採柔和灰線，滑過或點選名單／圓點即可高亮對應路線。",
      "附近店家一次找回最多 30 間，預設顯示 10 間並支援分類分頁與「顯示更多店家」。",
      "開房間新增 40 個迷因預設名字、一鍵換名骰子，撞名時自動補上序號（如 奶龍 2）。",
      "正式網址切換為 meet.tommypan.com（舊網址自動永久轉址）。",
    ],
  },
  {
    version: "1.1.0",
    date: "2026-12-25",
    headline: "介面改版與精準 Google 分店連結",
    items: [
      "全新 Taipei Civic Atlas 介面，支援淺色／深色同步切換與手機端體驗最佳化。",
      "附近店家支援草稿多選，勾完按確認才一次搜尋，並過濾非聚餐雜訊。",
      "支援免費 Google Places IDs Only 分店定位與 SQLite 快取，減少連鎖店重複搜尋。",
    ],
  },
  {
    version: "1.0.0",
    date: "2026-12-20",
    headline: "約哪見｜台灣找集合點正式上線",
    items: [
      "預處理全台灣 OpenStreetMap 799,369 個路口與 1,979,402 條道路，支援公平／省時集合點與指定地點計算。",
      "支援多人共享地圖房間、捷運圖層與按需載入的搜尋動畫。",
    ],
  },
];

const SEEN_KEY = "trn.seen-version";

export function readSeenVersion(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

export function hasUnreadUpdate(): boolean {
  return readSeenVersion() !== APP_VERSION;
}

export function markUpdateSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, APP_VERSION);
  } catch {
    // Private mode can block storage; dismiss still applies for this mount.
  }
}
