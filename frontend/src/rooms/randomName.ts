/** 2024–2026 Taiwan & Mandarin internet meme names for shared map rooms. */
export const DEFAULT_ROOM_NAMES = [
  "奶龍",
  "牛來",
  "奶蛙",
  "大笑奶龍",
  "黃色袋鼠",
  "醬板鴨",
  "圓頭耄耋",
  "旋轉貓",
  "哈基米",
  "曼波",
  "嗎嘍",
  "叮咚雞",
  "大狗叫",
  "鼠鼠",
  "烏薩奇",
  "吉伊卡哇",
  "小八",
  "飛鼠",
  "大強",
  "雪山狐狸",
  "木棍人",
  "耐克鯊魚",
  "轟炸鱷魚",
  "咖啡刺客",
  "芭蕾咖啡",
  "哥布林",
  "卡皮巴拉",
  "悲傷蛙",
  "吉娃娃",
  "尖叫雞",
  "流汗黃豆",
  "黃豆人",
  "修勾",
  "派大星",
  "章魚哥",
  "胖虎",
  "湯姆貓",
  "傑利鼠",
  "奧特曼",
  "喜羊羊",
] as const;

/** Picks a random preset name, avoiding `exclude` when more than one option exists. */
export function pickRandomRoomName(exclude?: string, random: () => number = Math.random): string {
  const pool =
    exclude !== undefined && DEFAULT_ROOM_NAMES.length > 1
      ? DEFAULT_ROOM_NAMES.filter((name) => name !== exclude)
      : DEFAULT_ROOM_NAMES;
  const index = Math.floor(random() * pool.length) % pool.length;
  return pool[index] ?? DEFAULT_ROOM_NAMES[0];
}
