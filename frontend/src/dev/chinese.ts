import { S2TW_CHARS } from "./s2twChars";

/**
 * Mainland place words after simplified characters have become Traditional.
 * Longest first, matching `backend/app/chinese.py`: 公交車 before 公交.
 */
const TAIWAN_PLACE_WORDS: readonly (readonly [string, string])[] = [
  ["出租車", "計程車"],
  ["公交車", "公車"],
  ["立交橋", "交流道"],
  ["地鐵", "捷運"],
  ["小區", "社區"],
  ["公交", "公車"],
];

/** Taiwan Traditional spelling. Letters keep their case. */
export function toTaiwan(text: string): string {
  let converted = "";
  for (const ch of text) converted += S2TW_CHARS[ch] ?? ch;
  for (const [mainland, taiwan] of TAIWAN_PLACE_WORDS) {
    if (converted.includes(mainland)) converted = converted.replaceAll(mainland, taiwan);
  }
  return converted;
}

/** `toTaiwan` plus lower case, for comparing a query with a stored name. */
export function matchKey(text: string): string {
  return toTaiwan(text).toLowerCase();
}
