"use client";

import { CalendarDays } from "lucide-react";
import { useTranslation } from "../i18n/LanguageProvider";

export type Period = "today" | "week" | "month" | "lastMonth" | "custom";
/** Selected report range. `from` and `to` ("YYYY-MM-DD", inclusive) are only used when period is "custom". */
export type ReportRange = { period: Period; from: string; to: string };

export function toInputDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfToday() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
}

function parseInputDate(value: string): Date {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function defaultRange(): ReportRange {
  const today = startOfToday();
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  return { period: "month", from: toInputDate(monthStart), to: toInputDate(today) };
}

/** First day of the range, and the day after its last day (exclusive end). */
export function rangeBounds(range: ReportRange): { start: Date; end: Date } {
  const today = startOfToday();
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
  if (range.period === "custom" && range.from && range.to) {
    const start = parseInputDate(range.from);
    const end = parseInputDate(range.to); end.setDate(end.getDate() + 1);
    return end > start ? { start, end } : { start, end: new Date(start.getTime() + 86_400_000) };
  }
  if (range.period === "lastMonth") {
    return { start: new Date(today.getFullYear(), today.getMonth() - 1, 1), end: new Date(today.getFullYear(), today.getMonth(), 1) };
  }
  const start = new Date(today);
  if (range.period === "week") start.setDate(start.getDate() - 6);
  if (range.period === "month") start.setDate(1);
  return { start, end: tomorrow };
}

/** Each calendar day in the range, with its exclusive end. */
export function rangeDays(range: ReportRange): Array<{ date: Date; next: Date }> {
  const { start, end } = rangeBounds(range);
  const days: Array<{ date: Date; next: Date }> = [];
  const cursor = new Date(start);
  while (cursor < end) {
    const next = new Date(cursor); next.setDate(next.getDate() + 1);
    days.push({ date: new Date(cursor), next });
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

export function dayLabel(date: Date, range: ReportRange, dayCount: number) {
  if (range.period === "custom" && dayCount > 31) return date.toLocaleDateString("es-MX", { day: "numeric", month: "numeric" });
  return range.period === "month" || range.period === "lastMonth" || range.period === "custom"
    ? date.toLocaleDateString("es-MX", { day: "numeric" })
    : date.toLocaleDateString("es-MX", { weekday: "short" }).replace(".", "");
}

export function rangeFileLabel(range: ReportRange): string {
  if (range.period !== "custom") return range.period;
  return `${range.from}_to_${range.to}`;
}

export function ReportRangePicker({ value, onChange }: { value: ReportRange; onChange: (range: ReportRange) => void }) {
  const { t } = useTranslation();
  const today = toInputDate(startOfToday());
  const periods: Array<{ key: Period; label: string }> = [
    { key: "today", label: t("reports.today") }, { key: "week", label: t("reports.last7Days") },
    { key: "month", label: t("reports.thisMonth") }, { key: "lastMonth", label: t("reports.lastMonth") }, { key: "custom", label: t("reports.custom") },
  ];
  return <>
    {value.period === "custom" && <div className="report-dates">
      <label>{t("reports.from")}<input type="date" value={value.from} max={value.to || today} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value, to: value.to < e.target.value ? e.target.value : value.to })} /></label>
      <label>{t("reports.to")}<input type="date" value={value.to} min={value.from} max={today} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value, from: value.from > e.target.value ? e.target.value : value.from })} /></label>
    </div>}
    <div className="report-period" role="group" aria-label={t("reports.period")}>
      <CalendarDays size={16} aria-hidden="true" />
      {periods.map((item) => <button key={item.key} onClick={() => onChange({ ...value, period: item.key })} className={value.period === item.key ? "active" : ""}>{item.label}</button>)}
    </div>
  </>;
}
