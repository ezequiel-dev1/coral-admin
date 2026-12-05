/** Shared (browser + server) attendance rules. */

export const ATTENDANCE_TZ = "America/Tijuana";
/** The business day runs 04:00 to 03:59 local time so closing shifts stay on one day. */
export const BUSINESS_DAY_START_HOUR = 4;

export type AttendanceEventType = "clock_in" | "clock_out" | "break_start" | "break_end";
export const ATTENDANCE_EVENT_TYPES: AttendanceEventType[] = ["clock_in", "break_start", "break_end", "clock_out"];

export type AttendanceEvent = {
  employeeId: string;
  /** ISO instant; sort key. */
  occurredAt: string;
  eventId: string;
  type: AttendanceEventType;
  source: "manual" | "clock" | "face";
  /** Local business date (YYYY-MM-DD), see businessDateOf. */
  businessDate: string;
  recordedBy: string;
  reason?: string;
};

function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ATTENDANCE_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") };
}

/** Business date (YYYY-MM-DD) an instant belongs to. 00:00-03:59 counts toward the previous day. */
export function businessDateOf(instant: Date | string): string {
  const { year, month, day, hour } = localParts(typeof instant === "string" ? new Date(instant) : instant);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (hour < BUSINESS_DAY_START_HOUR) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export type WorkState = "out" | "working" | "on_break";

/** State after the employee's most recent event (undefined = no events yet). */
export function stateAfter(last?: AttendanceEventType): WorkState {
  if (last === "clock_in" || last === "break_end") return "working";
  if (last === "break_start") return "on_break";
  return "out";
}

const ALLOWED: Record<WorkState, AttendanceEventType[]> = {
  out: ["clock_in"],
  working: ["break_start", "clock_out"],
  on_break: ["break_end"],
};

/** Event types that make sense after the employee's most recent event. */
export function allowedTypes(last: AttendanceEventType | undefined): AttendanceEventType[] {
  return ALLOWED[stateAfter(last)];
}

export function isAllowedTransition(last: AttendanceEventType | undefined, next: AttendanceEventType): boolean {
  return ALLOWED[stateAfter(last)].includes(next);
}

export type DaySummary = {
  employeeId: string;
  status: "absent" | WorkState | "done";
  firstIn?: string;
  lastEvent?: string;
  workedMinutes: number;
  breakMinutes: number;
};

/** Totals for one employee's events on one business date. Open spans count up to `now`. */
export function summarizeDay(employeeId: string, events: AttendanceEvent[], now = new Date()): DaySummary {
  const sorted = events.filter((e) => e.employeeId === employeeId).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  if (sorted.length === 0) return { employeeId, status: "absent", workedMinutes: 0, breakMinutes: 0 };
  let workedMs = 0;
  let breakMs = 0;
  let workStart: number | null = null;
  let breakStart: number | null = null;
  for (const e of sorted) {
    const at = new Date(e.occurredAt).getTime();
    if (e.type === "clock_in" || e.type === "break_end") {
      if (e.type === "break_end" && breakStart !== null) {
        breakMs += at - breakStart;
        breakStart = null;
      }
      workStart = at;
    } else {
      if (workStart !== null) workedMs += at - workStart;
      workStart = null;
      if (e.type === "break_start") breakStart = at;
    }
  }
  const nowMs = now.getTime();
  if (workStart !== null) workedMs += Math.max(0, nowMs - workStart);
  if (breakStart !== null) breakMs += Math.max(0, nowMs - breakStart);
  const last = sorted[sorted.length - 1];
  const state = stateAfter(last.type);
  return {
    employeeId,
    status: last.type === "clock_out" ? "done" : state,
    firstIn: sorted.find((e) => e.type === "clock_in")?.occurredAt,
    lastEvent: last.occurredAt,
    workedMinutes: Math.round(workedMs / 60000),
    breakMinutes: Math.round(breakMs / 60000),
  };
}
