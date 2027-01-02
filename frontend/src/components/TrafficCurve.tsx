import { TriangleAlert } from "lucide-react";
import type { DayType, DayTypeOverride } from "../types/api";

function cyclicGaussian(hour: number, center: number, sigma: number, amp: number): number {
  const diff = ((((hour - center + 12) % 24) + 24) % 24) - 12;
  const z = diff / sigma;
  return amp * Math.exp(-0.5 * z * z);
}

/** Exact mirror of backend/app/algorithms/traffic.py for instant 24h curve rendering. */
export function trafficMultiplier(hour: number, dayType: DayType, mode: "car" | "scooter" = "car"): number {
  const h = ((hour % 24) + 24) % 24;
  const isScooter = mode === "scooter";
  if (dayType === "weekday") {
    return 1 + cyclicGaussian(h, 8.25, 0.85, isScooter ? 0.14 : 0.34) + cyclicGaussian(h, 17.5, 1.05, isScooter ? 0.2 : 0.6);
  }
  if (dayType === "weekend") {
    return 1 + cyclicGaussian(h, 14.5, 2.2, isScooter ? 0.09 : 0.26) + cyclicGaussian(h, 17.75, 1.3, isScooter ? 0.05 : 0.12);
  }
  return 1 + cyclicGaussian(h, 11.25, 1.8, isScooter ? 0.09 : 0.28) + cyclicGaussian(h, 16.75, 2.0, isScooter ? 0.12 : 0.34);
}

/** Local Asia/Taipei fractional hour [0, 24). */
export function taipeiNowHour(): number {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60_000;
  const tw = new Date(utcMs + 8 * 3_600_000);
  return Math.round((tw.getHours() + tw.getMinutes() / 60) * 2) / 2;
}

export function formatHour(hour: number): string {
  const totalMin = Math.round((((hour % 24) + 24) % 24) * 60) % (24 * 60);
  const hh = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const mm = String(totalMin % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Detect Taiwan national holidays client-side for immediate badge display before solving. */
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

export function resolveDayType(override: DayTypeOverride): { dayType: DayType; holidayName: string | null } {
  const todayHoliday = taipeiTodayHoliday();
  if (override === "weekday") return { dayType: "weekday", holidayName: null };
  if (override === "weekend") return { dayType: "weekend", holidayName: null };
  if (override === "holiday") return { dayType: "holiday", holidayName: todayHoliday ?? "國定假日" };
  if (todayHoliday) return { dayType: "holiday", holidayName: todayHoliday };
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60_000;
  const tw = new Date(utcMs + 8 * 3_600_000);
  const day = tw.getDay();
  return { dayType: day === 0 || day === 6 ? "weekend" : "weekday", holidayName: null };
}

interface Props {
  departureHour: number;
  onDepartureHour: (hour: number) => void;
  dayTypeOverride: DayTypeOverride;
  onDayTypeOverride: (d: DayTypeOverride) => void;
}

const DAY_OPTIONS: { value: DayTypeOverride; label: string }[] = [
  { value: "auto", label: "自動" },
  { value: "weekday", label: "平日" },
  { value: "weekend", label: "假日" },
  { value: "holiday", label: "國定" },
];

const W = 280;
const H = 64;
const PAD_X = 6;
const PAD_TOP = 6;
const PAD_BOTTOM = 14;
const Y_MIN = 0.96;
const Y_MAX = 1.72;

function toX(hour: number): number {
  return PAD_X + (Math.max(0, Math.min(24, hour)) / 24) * (W - PAD_X * 2);
}

function toY(mult: number): number {
  const ratio = Math.max(0, Math.min(1, (mult - Y_MIN) / (Y_MAX - Y_MIN)));
  return H - PAD_BOTTOM - ratio * (H - PAD_TOP - PAD_BOTTOM);
}

function curvePath(dayType: DayType, mode: "car" | "scooter"): string {
  const pts: string[] = [];
  for (let i = 0; i <= 48; i++) {
    const h = i * 0.5;
    const x = toX(h).toFixed(1);
    const y = toY(trafficMultiplier(h === 24 ? 23.999 : h, dayType, mode)).toFixed(1);
    pts.push(`${i === 0 ? "M" : "L"}${x},${y}`);
  }
  return pts.join(" ");
}

function areaPath(dayType: DayType): string {
  const baseY = toY(1.0).toFixed(1);
  return `${curvePath(dayType, "car")} L${toX(24).toFixed(1)},${baseY} L${toX(0).toFixed(1)},${baseY} Z`;
}

export default function TrafficCurve({
  departureHour,
  onDepartureHour,
  dayTypeOverride,
  onDayTypeOverride,
}: Props) {
  const { dayType, holidayName } = resolveDayType(dayTypeOverride);
  const carMult = trafficMultiplier(departureHour, dayType, "car");
  const scooterMult = trafficMultiplier(departureHour, dayType, "scooter");
  const curX = toX(departureHour);
  const carY = toY(carMult);
  const scooterY = toY(scooterMult);
  const baseY = toY(1.0);

  return (
    <div className="traffic-card">
      <div className="traffic-card__head">
        <span className="traffic-card__title">
          出發時段 <strong>{formatHour(departureHour)}</strong>
        </span>
        <span className="traffic-card__mults">
          <span className="traffic-card__pill is-car">汽車 {carMult.toFixed(2)}×</span>
          <span className="traffic-card__pill is-scooter">機車 {scooterMult.toFixed(2)}×</span>
        </span>
      </div>
      <div className="traffic-card__days" role="radiogroup" aria-label="日別車流曲線">
        {DAY_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={dayTypeOverride === opt.value}
            className={dayTypeOverride === opt.value ? "on" : undefined}
            onClick={() => onDayTypeOverride(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <svg
        className="traffic-card__svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`24小時車流曲線：${formatHour(departureHour)} 汽車 ${carMult.toFixed(2)} 倍、機車 ${scooterMult.toFixed(2)} 倍`}
      >
        <line x1={PAD_X} y1={baseY} x2={W - PAD_X} y2={baseY} className="traffic-card__baseline" />
        <path d={areaPath(dayType)} className="traffic-card__area" />
        <path d={curvePath(dayType, "scooter")} className="traffic-card__line is-scooter" />
        <path d={curvePath(dayType, "car")} className="traffic-card__line is-car" />
        <line x1={curX} y1={PAD_TOP} x2={curX} y2={baseY} className="traffic-card__cursor" />
        <circle cx={curX} cy={scooterY} r={3} className="traffic-card__dot is-scooter" />
        <circle cx={curX} cy={carY} r={3.5} className="traffic-card__dot is-car" />
        {[0, 6, 12, 18, 24].map((h) => (
          <text key={h} x={toX(h)} y={H - 2} className="traffic-card__tick" textAnchor={h === 0 ? "start" : h === 24 ? "end" : "middle"}>
            {h}
          </text>
        ))}
      </svg>
      <input
        type="range"
        className="traffic-card__slider"
        min={0}
        max={23.5}
        step={0.5}
        value={departureHour}
        aria-label="選擇出發時間"
        onChange={(e) => onDepartureHour(Number(e.target.value))}
      />
      {dayType === "holiday" && (
        <p className="traffic-holiday-banner" role="status">
          <TriangleAlert size={14} aria-hidden />
          <span>今日為國定假日（{holidayName ?? "國定假日"}），車流與平常不同，預估時間可能不準</span>
        </p>
      )}
    </div>
  );
}
