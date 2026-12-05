import { NextRequest, NextResponse } from "next/server";
import { isAttendanceViewer } from "@/app/lib/adminAuth";
import { DATE_PATTERN, listEventsByDate } from "@/app/lib/attendance-events-server";
import { APP_ENV } from "@/app/lib/tables";

export const dynamic = "force-dynamic";

/** Attendance events for one business date (?date=YYYY-MM-DD). UAT only for now. */
export async function GET(req: NextRequest) {
  if (APP_ENV !== "uat") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!isAttendanceViewer(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const date = req.nextUrl.searchParams.get("date") ?? "";
  if (!DATE_PATTERN.test(date)) return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
  try {
    return NextResponse.json({ events: await listEventsByDate(date) });
  } catch (err) {
    console.error("[attendance] list failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not load attendance" }, { status: 502 });
  }
}
