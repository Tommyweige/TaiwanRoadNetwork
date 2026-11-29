/** Short lessons for the opt-in coach. Copy uses glossary words. */

export type DemoKind =
  | "tabs"
  | "search"
  | "map"
  | "rename"
  | "objective"
  | "speed"
  | "press"
  | "playback"
  | "sheet"
  | "swap"
  | "pin"
  | "zoom"
  | "locate"
  | "layers"
  | "expand"
  | "credit";

export type LessonId =
  | "mode"
  | "search"
  | "map"
  | "friends"
  | "objective"
  | "speed"
  | "solve"
  | "destination"
  | "fixed"
  | "route"
  | "routeSolve"
  | "playback"
  | "recalculate"
  | "sheet"
  | "zoom"
  | "locate"
  | "layers"
  | "result"
  | "attrib";

export interface Lesson {
  id: LessonId;
  title: string;
  body: string;
  demo: DemoKind;
}

export const LESSONS: Record<LessonId, Lesson> = {
  mode: {
    id: "mode",
    title: "模式",
    body: "切換要做的事：找集合點、看 A→B 路線，或到指定地點。地圖上接下來點下去的位置，會跟著這個模式走。",
    demo: "tabs",
  },
  search: {
    id: "search",
    title: "搜尋地點",
    body: "輸入地名或地址，把朋友、目的地、起點或終點放到那個地點。點前面的標籤可以切換這次要放的是誰。",
    demo: "search",
  },
  map: {
    id: "map",
    title: "在地圖上放位置",
    body: "找集合點時，點地圖放一位朋友（2 到 10 位）。到指定地點要先放目的地。A→B 路線依序放起點和終點。拖曳標記可以改位置。",
    demo: "map",
  },
  friends: {
    id: "friends",
    title: "朋友",
    body: "改這位朋友的名字，或把他移出這次計算。位置一改，之前的集合點就過期，要重新計算。",
    demo: "rename",
  },
  objective: {
    id: "objective",
    title: "集合點目標",
    body: "總距離最短：大家的道路距離加總最小。最遠那位最短：讓最遠那位朋友的道路距離盡量短。",
    demo: "objective",
  },
  speed: {
    id: "speed",
    title: "動畫速度",
    body: "搜尋動畫播完要多久。放慢可以看出每位朋友的路口怎麼一個一個被確定。",
    demo: "speed",
  },
  solve: {
    id: "solve",
    title: "找集合點",
    body: "至少兩位朋友放好後按這裡。系統沿可開車道路算出集合點，並播放搜尋動畫。",
    demo: "press",
  },
  destination: {
    id: "destination",
    title: "目的地",
    body: "先在地圖上點一下放目的地。放好之後，才能加入要出發的人。",
    demo: "pin",
  },
  fixed: {
    id: "fixed",
    title: "開始計算",
    body: "目的地和至少一位出發的人放好後，計算每人開到目的地的道路距離。",
    demo: "press",
  },
  route: {
    id: "route",
    title: "起點與終點",
    body: "在地圖上先放起點、再放終點。清除會拿掉兩端，對調會把起點和終點交換。",
    demo: "swap",
  },
  routeSolve: {
    id: "routeSolve",
    title: "找路線",
    body: "起點和終點都放好後，沿可開車道路找出最短路線，並播放搜尋動畫。",
    demo: "press",
  },
  playback: {
    id: "playback",
    title: "搜尋動畫",
    body: "播放或暫停，用上一步、下一步看路口怎麼被確定，重播再看一次，或直接看結果。",
    demo: "playback",
  },
  recalculate: {
    id: "recalculate",
    title: "重新計算",
    body: "朋友或起終點的位置改了，畫面上先留著舊結果。按這裡用新的位置再算一次道路距離。",
    demo: "press",
  },
  sheet: {
    id: "sheet",
    title: "面板高度",
    body: "點一下或上下拖這條把手，改變面板高度。地圖不會被蓋住。",
    demo: "sheet",
  },
  zoom: {
    id: "zoom",
    title: "縮放地圖",
    body: "放大或縮小，方便把朋友放到道路附近。",
    demo: "zoom",
  },
  locate: {
    id: "locate",
    title: "對準標記",
    body: "把目前的朋友、目的地或起終點收回畫面裡。",
    demo: "locate",
  },
  layers: {
    id: "layers",
    title: "地圖圖層",
    body: "開關底圖上的道路、地名等，讓朋友和路線比較清楚。",
    demo: "layers",
  },
  result: {
    id: "result",
    title: "結果摘要",
    body: "點這列展開集合點和每位朋友的道路距離，再點一次就收起來，地圖可以多留一點。",
    demo: "expand",
  },
  attrib: {
    id: "attrib",
    title: "地圖出處",
    body: "這裡列出底圖的資料來源。道路來自 OpenStreetMap。",
    demo: "credit",
  },
};
