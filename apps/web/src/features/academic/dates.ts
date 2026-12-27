import type { Lang } from "@/lib/i18n";

const japanDate = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Tokyo",
});
const japanTime = new Intl.DateTimeFormat("ja-JP", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Tokyo",
});

function calendarDate(day: string) {
  return new Date(`${day}T00:00:00Z`);
}

export function todayInJapan() {
  return japanDate.format(new Date());
}

export function addDays(day: string, count: number) {
  const date = calendarDate(day);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function weekday(day: string) {
  return calendarDate(day).getUTCDay() || 7;
}

export function weekStart(day: string) {
  return addDays(day, 1 - weekday(day));
}

export function dayLabel(day: string, lang: Lang, format: Intl.DateTimeFormatOptions) {
  return calendarDate(day).toLocaleDateString(lang === "ja" ? "ja-JP" : "en-US", { ...format, timeZone: "UTC" });
}

export function clockTime(value: string) {
  return value.includes("T") ? japanTime.format(new Date(value)) : value.slice(0, 5);
}

export function schoolDateRange(start: string, end: string, lang: Lang) {
  const format = { month: "short", day: "numeric" } as const;
  return start === end
    ? dayLabel(start, lang, format)
    : `${dayLabel(start, lang, format)} – ${dayLabel(end, lang, format)}`;
}
