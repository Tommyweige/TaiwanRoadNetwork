export interface ChangelogEntry {
  version: string;
  date: string;
  headline: string;
  items: string[];
}

export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "1.3.1";

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: "1.3.1",
    date: "2026-12-26",
    headline: "改為可翻頁的 4 張使用說明卡片",
    items: [
      "將原本塞在右側欄的範例卡片移出，改為首次造訪時跳出的 4 頁可翻頁、可滑動導覽卡片（支援鍵盤左右鍵與 Esc）。",
      "最後一頁保留 3 組一鍵台灣範例（台北找火鍋／台中喝咖啡／高雄吃燒肉），右欄保持乾淨俐落。",
      "之後可隨時從空白右欄或地圖左下角「i」選單點選「使用說明」再次開啟。",
    ],
  },
  {
    version: "1.3.0",
    date: "2026-12-26",
    headline: "新增一鍵範例卡片、隱私說明與分享預覽圖",
    items: [
      "首頁新增 3 張台灣範例卡片（台北找火鍋／台中喝咖啡／高雄吃燒肉），不用找朋友就能 3 秒看懂完整結果與附近店家。",
      "清楚標示免登入、不儲存定位紀錄、房間 12 小時自動過期，不開 GPS 也能直接搜尋或點地圖。",
      "調整說明文案為更誠實的「沿台灣實際道路算出折衷的集合點」（均速 40 公里粗估，未含即時路況）。",
      "更新 LINE / Threads 分享預覽圖為 1200×630 多路線與店家實景卡片。",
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
