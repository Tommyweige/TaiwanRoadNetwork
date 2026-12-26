import type { ShopCategoryId } from "./shopCategories";

export interface DemoPresetFriend {
  name: string;
  lat: number;
  lng: number;
}

export interface DemoPreset {
  id: string;
  title: string;
  subtitle: string;
  categories: readonly ShopCategoryId[];
  friends: readonly DemoPresetFriend[];
}

/** Verified Taiwan demo scenarios so first-time visitors can see a real result in one click. */
export const DEMO_PRESETS: readonly DemoPreset[] = [
  {
    id: "taipei-hotpot",
    title: "台北 3 人找火鍋",
    subtitle: "臺北車站 · 板橋車站 · 松山站",
    categories: ["hotpot"],
    friends: [
      { name: "臺北車站", lat: 25.04624, lng: 121.51747 },
      { name: "板橋車站", lat: 25.0139, lng: 121.4625 },
      { name: "松山站", lat: 25.05007, lng: 121.57747 },
    ],
  },
  {
    id: "taichung-cafe",
    title: "台中 3 人喝咖啡",
    subtitle: "臺中車站 · 勤美誠品 · 高鐵臺中站",
    categories: ["cafe"],
    friends: [
      { name: "臺中車站", lat: 24.1369, lng: 120.6848 },
      { name: "勤美誠品綠園道", lat: 24.1511, lng: 120.6641 },
      { name: "高鐵臺中站", lat: 24.11007, lng: 120.614 },
    ],
  },
  {
    id: "kaohsiung-yakiniku",
    title: "高雄 3 人吃燒肉",
    subtitle: "高雄車站 · 駁二藝術特區 · 巨蛋站",
    categories: ["yakiniku"],
    friends: [
      { name: "高雄車站", lat: 22.63934, lng: 120.30265 },
      { name: "駁二藝術特區", lat: 22.62, lng: 120.2816 },
      { name: "巨蛋站", lat: 22.66562, lng: 120.30326 },
    ],
  },
];
