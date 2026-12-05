import { NextRequest, NextResponse } from "next/server";
import { actorOf, isAttendanceViewer } from "@/app/lib/adminAuth";
import { recordClockEvent } from "@/app/lib/attendance-events-server";
import { EMPLOYEE_ID, EnrollmentError } from "@/app/lib/attendance-server";
import { APP_ENV } from "@/app/lib/tables";

export const dynamic = "force-dynamic";

/** Clock button: records an event for an employee at the current time. Managers and administrators. UAT only for now. */
export async function POST(req: NextRequest) {
  if (APP_ENV !== "uat") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!isAttendanceViewer(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  let body: { employeeId?: unknown; type?: unknown; via?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  if (typeof body.employeeId !== "string" || !EMPLOYEE_ID.test(body.employeeId)) {
    return NextResponse.json({ error: "Invalid employee id" }, { status: 400 });
  }
  try {
    const event = await recordClockEvent(body.employeeId, body.type, actorOf(req), body.via === "face" ? "face" : "clock");
    return NextResponse.json({ event });
  } catch (err) {
    if (err instanceof EnrollmentError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[attendance] clock failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not record the event" }, { status: 502 });
  }
}
