import { TriangleAlert } from "lucide-react";

/** Detect Taiwan national holidays in Asia/Taipei (UTC+8) for immediate banner display. */
export function taipeiTodayHoliday(): string | null {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60_000;
  const tw = new Date(utcMs + 8 * 3_600_000);
  const iso = `${tw.getFullYear()}-${String(tw.getMonth() + 1).padStart(2, "0")}-${String(tw.getDate()).padStart(2, "0")}`;
  if (iso >= "2027-01-01" && iso <= "2027-01-03") return "元旦連假";
  if (iso >= "2027-02-04" && iso <= "2027-02-10") return "春節連假";
  if (iso >= "2027-02-27" && iso <= "2027-03-01") return "和平紀念日連假";
  if (iso >= "2027-04-03" && iso <= "2027-04-06") return "兒童節及清明連假";
  if (iso >= "2027-04-30" && iso <= "2027-05-02") return "勞動節連假";
  if (iso === "2027-06-09") return "端午節";
  if (iso === "2027-09-15") return "中秋節";
  if (iso >= "2027-10-09" && iso <= "2027-10-11") return "國慶連假";
  if (iso >= "2027-10-23" && iso <= "2027-10-25") return "光復節連假";
  if (iso >= "2027-12-24" && iso <= "2027-12-26") return "行憲紀念日連假";
  if (iso >= "2027-12-31" && iso <= "2028-01-02") return "2028 元旦連假";
  const md = iso.slice(5);
  const fixed: Record<string, string> = {
    "01-01": "元旦",
    "02-28": "和平紀念日",
    "04-04": "兒童節",
    "04-05": "清明節",
    "05-01": "勞動節",
    "10-10": "國慶日",
    "10-25": "臺灣光復節",
    "12-25": "行憲紀念日",
  };
  return fixed[md] ?? null;
}

export default function HolidayBanner() {
  const holiday = taipeiTodayHoliday();
  if (!holiday) return null;
  return (
    <p className="traffic-holiday-banner" role="status">
      <TriangleAlert size={14} aria-hidden />
      <span>今日為國定假日（{holiday}），車流與平常不同，預估時間可能不準</span>
    </p>
  );
}
