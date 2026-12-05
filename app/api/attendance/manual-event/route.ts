import { NextRequest, NextResponse } from "next/server";
import { actorOf, isAdminRequest } from "@/app/lib/adminAuth";
import { recordManualEvent } from "@/app/lib/attendance-events-server";
import { EMPLOYEE_ID, EnrollmentError } from "@/app/lib/attendance-server";
import { APP_ENV } from "@/app/lib/tables";

export const dynamic = "force-dynamic";

/** Administrator-entered clock event with a required reason. UAT only for now. */
export async function POST(req: NextRequest) {
  if (APP_ENV !== "uat") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!isAdminRequest(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  let body: { employeeId?: unknown; type?: unknown; occurredAt?: unknown; reason?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  if (typeof body.employeeId !== "string" || !EMPLOYEE_ID.test(body.employeeId)) {
    return NextResponse.json({ error: "Invalid employee id" }, { status: 400 });
  }
  try {
    const event = await recordManualEvent(
      { employeeId: body.employeeId, type: body.type, occurredAt: body.occurredAt, reason: body.reason },
      actorOf(req),
    );
    return NextResponse.json({ event });
  } catch (err) {
    if (err instanceof EnrollmentError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[attendance] manual event failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not record the event" }, { status: 502 });
  }
}
